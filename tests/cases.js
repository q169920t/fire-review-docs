// 案件管理、追蹤事項的畫面測試。執行：bash tests/cases.sh [截圖資料夾用環境變數 SHOTS]
const { chromium } = require('playwright'); const { spawn } = require('child_process');
const fs = require('fs'), path = require('path');
const W = process.env.E2E_WORK, PORT = 47397, R = path.join(W, 'root'), CMD = path.join(R, '案件管理');
const TRASH = path.join(W, 'trash'), has = (...p) => fs.existsSync(path.join(...p));
const results = [], check = (n, ok, x = '') => { results.push(!!ok); console.log(`CHECK ${ok ? 'PASS' : 'FAIL'} ${n} ${x}`); }, sleep = ms => new Promise(r => setTimeout(r, ms));
const ymd = d => new Date(Date.now() + 8 * 36e5 + d * 864e5).toISOString().slice(0, 10);
const ST = [[0, '前置作業'], [3, '圖說繪製'], [4, '圖審文件準備'], [5, '圖審掛件'], [6, '圖審缺失改善'], [7, '圖審核准'], [12, '結案']].map(([n, name]) => ({ n, name }));
const C = (id, name, stage, o) => ({ id, name, owner: '測試建設', contact: '王先生', phone: '04-0000', email: '', site: '測試市測試路', type: '新建', scope: ['審勘'], stages: ST, stage, block: '', updated: ymd(-2), created: ymd(-60), stopped: false, old: [], ...o });
const cases = [C('26-001', '測試倉儲', 5, { updated: ymd(-31) }), C('26-002', '測試醫院', 0), C('26-003', '測試校舍', 6, { block: '等補件', old: ['26-009'] }), C('26-004', '測試廠房', 12), C('26-005', '只有工程', 5, { scope: ['工程'] }), C('26-006', '其他案', 5, { scope: [] })];
const put = results2 => fs.writeFileSync(path.join(CMD, '案件清單.json'), JSON.stringify({ v: 1, at: Date.now(), env: '正式', cases, results: results2 || {} }));
(async () => {
  fs.mkdirSync(path.join(CMD, '紀錄'), { recursive: true });
  const CASEDIR = path.join(W, 'root', '..', '案件', '測試倉儲'); fs.mkdirSync(path.join(CASEDIR, '圖面'), { recursive: true });
  fs.copyFileSync(path.join(W, 'pdf/F.pdf'), path.join(CASEDIR, '圖面', '平面圖.pdf')); fs.copyFileSync(path.join(W, 'pdf/custom.docx'), path.join(CASEDIR, '切結書.docx')); fs.writeFileSync(path.join(CASEDIR, '圖面.dwg'), 'x');
  const srv = spawn(process.env.FIRE_BIN, [], { env: { ...process.env, FIRE_PORT: String(PORT), FIRE_HOME: path.join(W, 'home'), FIRE_TRASH: TRASH, FIRE_UPDATE_BASE: 'http://127.0.0.1:1/' } }); await sleep(800);
  const b = await chromium.launch(), page = await b.newPage({ viewport: { width: 1400, height: 900 } }), errs = global.__errs = []; page.on('pageerror', e => errs.push(e.message)); page.setDefaultTimeout(8000);
  let pick = R; const opened = [];
  await page.route('**/api/pickdir', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ path: pick }) }));
  await page.route('**/api/open*', r => { opened.push(decodeURIComponent(r.request().url().split('path=')[1])); r.fulfill({ contentType: 'application/json', body: '{"ok":true}' }); });
  const shot = async n => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, n + '.png') }); };
  await page.goto(`http://127.0.0.1:${PORT}/`); await sleep(800); await page.click('button:has-text("選擇系統資料夾")'); await sleep(1500);
  const nav = t => page.click(`#nav button:has-text("${t}")`), ok = () => page.click('.modal .ft .btn.primary');
  await nav('案件管理'); await sleep(500); check('沒有清單時說明原因', (await page.textContent('#main')).includes('還沒開始連動'));
  put(); await page.fill('#userName', '小陳'); await page.dispatchEvent('#userName', 'change');
  await page.click('#cmReload'); await sleep(500); check('預設看我負責的，還沒分配是空的', (await page.textContent('.cm-list')).includes('目前沒有你負責的案件'));
  await page.click('button:has-text("看全部案件")'); await sleep(200);
  check('全部＝進行中 2 件（前置作業沒完成的不出現），最久沒動的在上面', (await page.locator('[data-case]').count()) === 2 && !(await page.isVisible('[data-case="26-002"]')) && !/只有工程|其他案/.test(await page.textContent('.cm-list')) && (await page.locator('[data-case]').first().textContent()).includes('31 天沒動'));
  await page.selectOption('#cmSt', 'block'); check('卡關只剩 1 件', (await page.locator('[data-case]').count()) === 1); await page.selectOption('#cmSt', 'on');

  // 分配
  await page.click('[data-case="26-001"]'); check('案件有四個分頁', (await page.locator('.cm-tabs button').allTextContents()).join() === '總覽,檔案,文件產出,PDF 編輯'); await page.click('#cmAssign'); await page.fill('#cmNewMan', '小林'); await page.click('.modal button:has-text("加入")');
  await page.click('[data-lead="小陳"]'); await page.click('[data-help="小林"]'); await ok(); await sleep(500);
  check('分配主辦與協辦', /主辦小陳.*協辦小林/.test(await page.textContent('#main')));
  await page.click('#cmBack'); await page.click('.cm-seg button:has-text("我負責的")'); await sleep(200); check('出現在我負責的', (await page.locator('[data-case]').count()) === 1);

  // 追蹤與筆記
  await page.click('[data-case="26-001"]'); await page.fill('#cmTodoText', '催建築師用印'); await page.fill('#cmTodoDue', ymd(-1)); await page.dispatchEvent('#cmTodoDue', 'change'); await page.click('#cmTodoAdd'); await sleep(400);
  await page.fill('#cmTodoText', '送件前核對圖號'); await page.fill('#cmTodoDue', ''); await page.click('#cmTodoAdd'); await sleep(400);
  await page.fill('#cmNoteText', '<b>業主</b>電話討論\n改用乾式'); await page.click('#cmNoteAdd'); await sleep(400);
  check('追蹤 2 項、過期標示、筆記照原文', (await page.locator('.cm-todo').count()) === 2 && (await page.locator('.cm-todo .tag.err').count()) === 1 && (await page.textContent('.cm-note .tx')) === '<b>業主</b>電話討論\n改用乾式');

  // 雲端資料夾
  const sec = t => page.click(`[data-sec="${t}"]`), names = () => page.locator('#cmFiles [data-file]').allTextContents(), row = n => page.locator(`tr:has([data-file="${n}"]) td`).nth(4), act = a => page.click(`[data-act="${a}"]`);
  await sec('files'); pick = CASEDIR; await page.click('#cmLink'); await sleep(800);
  check('列出檔案，資料夾在前', (await page.locator('[data-file]').first().getAttribute('data-file')) === '圖面' && (await page.locator('[data-file]').count()) === 3);
  await shot('detail');
  await page.click('[data-file="圖面.dwg"]'); await sleep(200); check('CAD 用原本程式開', opened.some(p => p.endsWith('圖面.dwg')));
  await page.click('[data-file="切結書.docx"]'); await page.waitForSelector('.cm-pv .docx'); check('Word 在畫面裡看', (await page.textContent('.cm-pv .body')).includes('測試切結書')); await page.keyboard.press('Escape');
  await page.click('[data-file="圖面"]'); await page.click('[data-file="平面圖.pdf"]'); await page.waitForSelector('.cm-pv canvas');
  const w0 = (await page.locator('.cm-pv .pg').boundingBox()).width; await page.click('.cm-pv button:has-text("＋")'); await sleep(500); check('PDF 在畫面裡看，可放大', (await page.locator('.cm-pv .pg').boundingBox()).width > w0 * 1.2 && await page.locator('.cm-pv canvas').count() === 1); await shot('pdf'); await page.click('#cmPvClose');

  // 檔案總管功能
  await page.click('.cm-path button >> nth=0'); await sleep(300);
  const png = await page.evaluate(() => { const mk = (w, t, c) => { const v = document.createElement('canvas'); v.width = w; v.height = t; const g = v.getContext('2d'); g.fillStyle = c; g.fillRect(0, 0, w, t); g.fillStyle = '#fff'; g.font = '200px sans-serif'; g.fillText(c, 60, 300); return v.toDataURL('image/jpeg').split(',')[1]; }; return [mk(3000, 2000, 'teal'), mk(1500, 3000, 'brown')]; });
  png.forEach((d, i) => fs.writeFileSync(path.join(CASEDIR, `照片${i + 1}.jpg`), Buffer.from(d, 'base64')));
  await page.click('#cmFiles button:has-text("重新整理")'); await sleep(300);
  check('重新整理看得到新檔案', (await names()).join() === '圖面,切結書.docx,圖面.dwg,照片1.jpg,照片2.jpg' || (await names()).length === 5, (await names()).join());
  await page.click('[data-file="照片1.jpg"]'); await page.waitForFunction(() => { const i = document.querySelector('.cm-ph img'); return i && i.naturalWidth; }); await sleep(200);
  const bx = await page.locator('.cm-ph .box').boundingBox(), im = await page.locator('.cm-ph img').boundingBox();
  check('照片是小視窗、整張看得到', bx.width <= 1400 * .73 && bx.height <= 900 * .77 && im.width <= bx.width && im.height < bx.height, JSON.stringify([bx, im])); await shot('photo');
  await page.keyboard.press('ArrowRight'); await sleep(400); const im2 = await page.locator('.cm-ph img').boundingBox();
  check('右鍵看下一張，直式也完整', (await page.textContent('.cm-ph .bar b')) === '照片2.jpg' && im2.height > im2.width && im2.y + im2.height <= bx.y + bx.height + 1);
  await page.click('.cm-ph .bar button:has-text("＋")'); await page.click('.cm-ph .bar button:has-text("＋")'); check('放大', (await page.locator('.cm-ph img').boundingBox()).height > im2.height * 1.4);
  await page.mouse.click(10, 450); check('點旁邊關閉', !(await page.isVisible('.cm-ph')));
  await row('照片1.jpg').click(); await page.keyboard.press('F2'); await page.fill('#cmName', '外觀.jpg'); await page.keyboard.press('Enter'); await sleep(500);
  check('F2 重新命名，改完保持選取', has(CASEDIR, '外觀.jpg') && !has(CASEDIR, '照片1.jpg') && (await page.locator('tr.on').count()) === 1);
  await row('照片2.jpg').click({ modifiers: ['Control'] }); check('Ctrl 多選', (await page.locator('tr.on').count()) === 2); await shot('files');
  await page.keyboard.press('Control+c'); await page.click('[data-file="圖面"]'); await sleep(300); await page.click('.cm-files', { position: { x: 200, y: 200 } }); await page.keyboard.press('Control+v'); await sleep(600);
  check('複製、貼到子資料夾', has(CASEDIR, '圖面', '外觀.jpg') && has(CASEDIR, '圖面', '照片2.jpg') && has(CASEDIR, '外觀.jpg'));
  await act('paste'); await page.click('.modal button:has-text("兩個都保留")'); await sleep(600); check('同名會問，可以兩個都保留', has(CASEDIR, '圖面', '外觀 (2).jpg'));
  await page.click('#cmAll'); await page.click('tr:has([data-file="平面圖.pdf"]) input'); await page.keyboard.press('Delete'); await page.waitForSelector('.modal'); await shot('delete'); await ok(); await sleep(500);
  check('刪除進回收筒', (await names()).join() === '平面圖.pdf' && fs.readdirSync(TRASH).length === 4);
  await act('mkdir'); await page.fill('#cmName', '新的'); await ok(); await sleep(400); await row('平面圖.pdf').click(); await act('cut'); await page.click('[data-file="新的"]'); await sleep(300); await act('paste'); await sleep(500);
  check('新增資料夾、剪下貼上', has(CASEDIR, '圖面', '新的', '平面圖.pdf') && !has(CASEDIR, '圖面', '平面圖.pdf'));
  await page.click('.cm-path button >> nth=0'); await sleep(300); await row('圖面').click(); await act('zip'); await ok(); await sleep(500); check('壓縮', has(CASEDIR, '圖面.zip'));
  await act('unzip'); await sleep(500); check('解壓縮到新資料夾', has(CASEDIR, '圖面 (2)', '圖面', '新的', '平面圖.pdf'));
  await page.fill('#cmFq', '平面'); await page.click('#cmDeep'); await sleep(400); check('連子資料夾一起找', (await names()).length === 2); await page.fill('#cmFq', ''); await sleep(400);
  fs.mkdirSync(path.join(W, 'out')); pick = path.join(W, 'out'); await row('外觀.jpg').click({ button: 'right' }); await sleep(150); await shot('menu'); await page.click('.cm-menu button:has-text("複製到其他資料夾")'); await sleep(500); check('匯出：複製到其他資料夾', has(W, 'out', '外觀.jpg'));
  await act('out'); await page.click('.cm-menu button:has-text("壓成 zip")'); await page.waitForSelector('#cmName'); await ok(); await sleep(500); check('匯出：zip 存到指定位置', has(W, 'out', '外觀.zip'));
  await row('照片2.jpg').click({ modifiers: ['Control'] }); await page.click('[data-file="圖面"] >> xpath=ancestor::tr//input'); await act('out'); await page.click('.cm-menu button:has-text("合併成一份 PDF")'); await page.fill('#cmMergeName', '照片集'); await shot('merge'); await ok(); await page.waitForFunction(() => document.querySelector('[data-file="照片集.pdf"]'), null, { timeout: 20000 });
  check('匯出：照片合併成 PDF，沒有過大', fs.statSync(path.join(CASEDIR, '照片集.pdf')).size < 1.5e6);
  const drag = await page.evaluateHandle(() => { const d = new DataTransfer(); d.items.add(new File(['hi'], '拖進來.txt')); return d; });
  await page.dispatchEvent('#cmFiles', 'drop', { dataTransfer: drag }); await sleep(600); check('拖檔案進來', has(CASEDIR, '拖進來.txt'));

  // PDF 編輯整合
  await row('照片集.pdf').click(); await act('edit'); await page.waitForSelector('.pe-card', { timeout: 20000 }); await sleep(500);
  check('從檔案直接編輯 PDF', (await page.locator('.pe-card').count()) === 2 && (await page.getAttribute('.cm-tabs .on', 'data-sec')) === 'pdf'); await shot('pdftab');
  await page.click('#peExport'); await page.waitForSelector('.modal .pe-name'); await shot('export'); check('匯出預設存回同一個資料夾', (await page.textContent('#peHome')).includes('測試倉儲'));
  pick = path.join(W, '不該用到'); await page.click('.modal .ft .btn.primary'); await page.waitForSelector('.modal .hd:has-text("匯出完成")', { timeout: 30000 }); await page.click('.modal button:has-text("關閉")');
  check('不用選資料夾就存好', has(CASEDIR, '照片集_編輯.pdf') && has(CASEDIR, '照片集_編輯.pdfedit'));
  await sec('files'); await sleep(500); check('回到檔案就看得到匯出的檔', (await names()).includes('照片集_編輯.pdf'));
  await page.click('[data-file="照片集_編輯.pdfedit"]'); await page.click('.modal button:has-text("換成這個")'); await page.waitForSelector('.pe-card', { timeout: 20000 }); await sleep(600);
  await page.evaluate(() => { pePush(); PE.pages.pop(); peRender(); }); const t1 = fs.statSync(path.join(CASEDIR, '照片集_編輯.pdfedit')).size; await page.keyboard.press('Control+s'); await sleep(1200);
  check('開啟紀錄後 Ctrl+S 直接存回', await page.evaluate(() => !PE.dirty && PE.rec.name === '照片集_編輯.pdfedit') && fs.statSync(path.join(CASEDIR, '照片集_編輯.pdfedit')).size !== t1);
  await nav('PDF 編輯'); await sleep(300); check('換地方時提醒還開著別的內容', await page.isVisible('#cmPdfBusy')); await page.click('#cmPdfClose'); await sleep(300); check('關閉後可以單獨使用', await page.isVisible('.pe-empty') && !(await page.isVisible('.cm-tabs')));

  // 文件產出整合
  await nav('案件管理'); await page.click('.cm-seg button:has-text("全部")'); await page.click('[data-case="26-001"]'); await sec('gen'); await sleep(500); await page.click('#cmNewSet'); await page.waitForSelector('#cmSetCat'); await ok(); await sleep(800);
  check('新文件帶入案件資料', await page.evaluate(() => S.cs.values['工程名稱'] === '測試倉儲' && S.cs.values['建築地址'] === '測試市測試路' && S.cs.cmId === '26-001')); await sleep(300);
  check('顯示存到案件資料夾', (await page.textContent('#cmWhere')).includes('測試倉儲')); await shot('gen');
  const gen = async abbr => { await page.evaluate(a => { S.cs.abbr = a; for (const f of S.settings.fields) S.cs.values[f.name] = S.cs.values[f.name] || ('測' + f.name); saveDraft(); generate(); }, abbr); for (let i = 0; i < 8; i++) { await sleep(700); if (await page.isVisible('.modal .hd:has-text("產出結果")')) break; const q = await page.$('.modal .ft .btn.primary'); if (q) await q.click(); } const t = await page.textContent('.modal'); await page.click('.modal button:has-text("關閉")'); return t; };
  await gen('倉儲'); check('文件直接產出到案件資料夾', has(CASEDIR, '案件資料.json') && fs.readdirSync(CASEDIR).some(f => /倉儲-.*docx$/.test(f)));
  await page.click('#genBack'); await sleep(600); check('案件裡看得到這份文件', (await page.locator('[data-set]').count()) === 1);
  await page.click('#cmNewSet'); await page.waitForSelector('#cmSetCat'); check('第二份可以沿用前一份資料', (await page.inputValue('#cmSetFrom')) !== '');
  await page.selectOption('#cmSetCat', { index: 1 }); await ok(); await sleep(800); check('沿用的資料有帶入', await page.evaluate(() => S.cs.abbr === '倉儲' && !S.editing && !S.cs.caseId));
  const j0 = fs.readFileSync(path.join(CASEDIR, '案件資料.json'), 'utf8'); await gen('倉儲B');
  check('第二份放到子資料夾，不蓋掉第一份', fs.readFileSync(path.join(CASEDIR, '案件資料.json'), 'utf8') === j0 && fs.readdirSync(CASEDIR).some(d => has(CASEDIR, d, '案件資料.json')));
  await page.evaluate(() => { S.cs.values['工程名稱'] = '改過'; saveDraft(); }); await page.click('#genBack'); await sleep(600); await shot('sets');
  check('兩份都在，沒存檔的有提示', (await page.locator('[data-set]').count()) === 2 && await page.isVisible('#cmResume'));
  await page.click('[data-set] >> nth=1 >> button:has-text("打開修正")'); await page.waitForSelector('.modal .hd:has-text("還沒存檔")'); await page.click('.modal button:has-text("存檔")'); await sleep(900);
  check('存檔後才換成另一份', await page.evaluate(() => S.cs.abbr === '倉儲' && !!S.editing)); await page.click('#genBack'); await sleep(600); check('存過的修改有標示', (await page.textContent('#cmSets')).includes('有修改還沒重新產出'));
  await sec('files'); await page.click('.cm-path button >> nth=0'); await sleep(400); await page.click('[data-file="案件資料.json"]'); await sleep(800); check('從檔案點案件資料也能打開修正', await page.evaluate(() => S.tab === 'gen' && S.cs.abbr === '倉儲' && !!S.editing));
  // 未連案件的文件
  await nav('案件管理'); await page.click('.cm-seg button:has-text("未連案件的文件")'); await page.click('#cmNewLoose'); await page.waitForSelector('#cmSetCat'); await ok(); await sleep(500);
  await page.evaluate(() => { S.cs.abbr = '測試校舍'; S.cs.values['工程名稱'] = '測試校舍'; saveDraft(); return saveCaseDraft(); }); await page.click('#genBack'); await sleep(600); await shot('loose');
  check('未連案件的文件列在一起', (await page.locator('[data-set]').count()) === 1); await page.click('[data-set] button:has-text("連到案件")'); check('先猜同名的案件', (await page.locator('.cm-pick input:checked').getAttribute('value')) === '26-003'); await ok(); await sleep(700);
  check('連好就移走', (await page.locator('[data-set]').count()) === 0); await page.click('.cm-seg button:has-text("全部")'); await page.click('[data-case="26-003"]'); await sec('gen'); await sleep(600); check('移到該案件', (await page.locator('[data-set]').count()) === 1);
  await nav('案件管理'); await page.click('[data-case="26-001"]');
  const rec = JSON.parse(fs.readFileSync(path.join(CMD, '紀錄', fs.readdirSync(path.join(CMD, '紀錄'))[0]), 'utf8'));
  check('換成別台電腦的路徑', await page.evaluate(() => JSON.stringify([
    cmCandidates({ abs: 'G:\\我的雲端硬碟\\##歌珊\\案件\\甲', root: 'G:\\我的雲端硬碟\\##歌珊\\審勘文件系統' }, 'H:\\.shortcut-targets-by-id\\AB\\##歌珊\\審勘文件系統', '\\')[0],
    cmCandidates({ abs: 'G:\\共用\\甲', root: 'D:\\x\\審勘' }, 'E:\\審勘', '\\')]) === JSON.stringify(['H:\\.shortcut-targets-by-id\\AB\\##歌珊\\案件\\甲', ['G:\\共用\\甲']])));

  // 關卡
  await page.click('#cmNext'); await ok(); await sleep(400);
  const box = path.join(CMD, '回傳'), f = fs.readdirSync(box)[0], q = JSON.parse(fs.readFileSync(path.join(box, f), 'utf8'));
  check('推進送出回傳檔、畫面先顯示同步中', q.op === 'stage' && q.from === 5 && q.stage === 6 && /^[\w-]{6,60}\.json$/.test(f) && (await page.textContent('#cmStage')).includes('同步中') && !(await page.isVisible('#cmNext')));
  cases[0].stage = 6; cases[0].updated = ymd(0); put({ [f.slice(0, -5)]: { ok: true, msg: '', at: Date.now() } }); await page.click('#cmReload'); await sleep(600);
  check('生效後收走回傳檔', fs.readdirSync(box).length === 0 && (await page.textContent('.cm-stages .now')) === '圖審缺失改善');
  await page.click('#cmBlock'); await page.fill('#cmBlockText', '等補圖'); await ok(); await sleep(300);
  const f2 = fs.readdirSync(box)[0]; put({ [f2.slice(0, -5)]: { ok: false, msg: '關卡已經被別人改過，請重新確認', at: 1 } }); await page.click('#cmReload'); await sleep(500);
  check('失敗會說原因，按知道了就收走', (await page.textContent('.cm-err')).includes('被別人改過')); await page.click('.cm-err button'); await sleep(300); check('失敗的回傳檔收走', fs.readdirSync(box).length === 0);
  await page.click('#cmBack'); await page.click('.cm-seg button:has-text("全部")'); 

  // 同事的檔合併：同一項取最後改的；舊案號跟著新案件
  const k = Object.keys(rec.recs).find(x => x.startsWith('todo|'));
  fs.writeFileSync(path.join(CMD, '紀錄', '小林-x.json'), JSON.stringify({ user: '小林', recs: { [k]: { v: { ...rec.recs[k].v, done: true, doneBy: '小林', doneAt: Date.now() }, by: '小林', at: Date.now() + 5 }, 'note|m1': { v: { c: '26-009', t: '併案前的筆記', by: '小林', at: 5 }, by: '小林', at: 5 } } }));
  fs.writeFileSync(path.join(CMD, '紀錄', '壞掉-y.json'), '{"recs":');
  await page.click('#cmReload'); await sleep(500); await nav('追蹤事項'); await sleep(300);
  check('追蹤頁只剩 1 項未完成', (await page.locator('.cm-todo').count()) === 1); await page.click('#main button:has-text("測試倉儲")'); await sleep(300); check('點案件名稱帶過去', (await page.textContent('#main')).includes('已完成 1 項'));
  await nav('案件管理'); await page.click('[data-case="26-003"]'); check('併案的筆記跟著走', (await page.textContent('.cm-note')).includes('併案前的筆記'));
  await nav('案件管理'); await sleep(200); await shot('list'); await nav('追蹤事項'); await sleep(200); await shot('track');
  check('左邊選單拿掉文件產出、掃描檔改名、我的案件', !/文件產出|掃描檔改名|我的案件/.test(await page.textContent('#nav')));
  check('畫面沒有錢的字樣', !/金額|請款|發票|報價|合約/.test(await page.evaluate(() => document.documentElement.innerHTML.match(/CM-JS-START[\s\S]*?CM-JS-END/)[0])));
  check('沒有畫面錯誤', !errs.length, errs.join(' / '));
  await b.close(); srv.kill(); console.log(`RESULT ${results.filter(Boolean).length}/${results.length}`); process.exit(results.every(Boolean) ? 0 : 1);
})().catch(e => { console.error('FATAL', e.message, global.__errs); process.exit(2); });
