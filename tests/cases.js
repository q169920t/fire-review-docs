// 案件管理、追蹤事項的畫面測試。執行：bash tests/cases.sh [截圖資料夾用環境變數 SHOTS]
const { chromium } = require('playwright'); const { spawn } = require('child_process');
const fs = require('fs'), path = require('path');
const W = process.env.E2E_WORK, PORT = 47397, R = path.join(W, 'root'), CMD = path.join(R, '案件管理');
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
  const srv = spawn(process.env.FIRE_BIN, [], { env: { ...process.env, FIRE_PORT: String(PORT), FIRE_HOME: path.join(W, 'home'), FIRE_UPDATE_BASE: 'http://127.0.0.1:1/' } }); await sleep(800);
  const b = await chromium.launch(), page = await b.newPage({ viewport: { width: 1400, height: 900 } }), errs = []; page.on('pageerror', e => errs.push(e.message));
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
  await page.click('[data-case="26-001"]'); await page.click('#cmAssign'); await page.fill('#cmNewMan', '小林'); await page.click('.modal button:has-text("加入")');
  await page.click('[data-lead="小陳"]'); await page.click('[data-help="小林"]'); await ok(); await sleep(500);
  check('分配主辦與協辦', /主辦 小陳.*協辦 小林/.test(await page.textContent('#main')));
  await page.click('#cmBack'); await page.click('.cm-seg button:has-text("我負責的")'); await sleep(200); check('出現在我負責的', (await page.locator('[data-case]').count()) === 1);

  // 追蹤與筆記
  await page.click('[data-case="26-001"]'); await page.fill('#cmTodoText', '催建築師用印'); await page.fill('#cmTodoDue', ymd(-1)); await page.dispatchEvent('#cmTodoDue', 'change'); await page.click('#cmTodoAdd'); await sleep(400);
  await page.fill('#cmTodoText', '送件前核對圖號'); await page.fill('#cmTodoDue', ''); await page.click('#cmTodoAdd'); await sleep(400);
  await page.fill('#cmNoteText', '<b>業主</b>電話討論\n改用乾式'); await page.click('#cmNoteAdd'); await sleep(400);
  check('追蹤 2 項、過期標示、筆記照原文', (await page.locator('.cm-todo').count()) === 2 && (await page.locator('.cm-todo .tag.err').count()) === 1 && (await page.textContent('.cm-note .tx')) === '<b>業主</b>電話討論\n改用乾式');

  // 雲端資料夾
  pick = CASEDIR; await page.click('#cmLink'); await sleep(800);
  check('列出檔案，資料夾在前', (await page.locator('[data-file]').first().getAttribute('data-file')) === '圖面' && (await page.locator('[data-file]').count()) === 3);
  await shot('detail');
  await page.click('[data-file="圖面.dwg"]'); await sleep(200); check('CAD 用原本程式開', opened.some(p => p.endsWith('圖面.dwg')));
  await page.click('[data-file="切結書.docx"]'); await page.waitForSelector('.cm-pv .docx'); check('Word 在畫面裡看', (await page.textContent('.cm-pv .body')).includes('測試切結書')); await page.keyboard.press('Escape');
  await page.click('[data-file="圖面"]'); await page.click('[data-file="平面圖.pdf"]'); await page.waitForSelector('.cm-pv canvas');
  const w0 = (await page.locator('.cm-pv .pg').boundingBox()).width; await page.click('.cm-pv button:has-text("＋")'); await sleep(500); check('PDF 在畫面裡看，可放大', (await page.locator('.cm-pv .pg').boundingBox()).width > w0 * 1.2 && await page.locator('.cm-pv canvas').count() === 1); await shot('pdf'); await page.click('#cmPvClose');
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
  for (const t of ['文件產出', '我的案件', 'PDF 編輯']) { await nav(t); await sleep(300); }
  check('畫面沒有錢的字樣', !/金額|請款|發票|報價|合約/.test(await page.evaluate(() => document.documentElement.innerHTML.match(/CM-JS-START[\s\S]*?CM-JS-END/)[0])));
  check('沒有畫面錯誤', !errs.length, errs.join(' / '));
  await b.close(); srv.kill(); console.log(`RESULT ${results.filter(Boolean).length}/${results.length}`); process.exit(results.every(Boolean) ? 0 : 1);
})().catch(e => { console.error('FATAL', e); process.exit(2); });
