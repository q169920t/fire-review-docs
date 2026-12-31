// exe 模式端對端測試：本機服務（Linux 開發版）+ Chromium
// 執行方式：bash tests/run.sh
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs'), path = require('path'), http = require('http');
const W = process.env.E2E_WORK || '/tmp/fire-e2e';
const BIN = process.env.FIRE_BIN || '/tmp/fire-dev';
const NEXT = JSON.parse(fs.readFileSync(path.join(W, 'upd', 'latest.json'), 'utf8')).app;
const CUR = fs.readFileSync(path.join(__dirname, '..', 'app', '審勘文件管理.html'), 'utf8').match(/APP_VERSION = '([0-9.]+)'/)[1];
const PORT = 47399, UPORT = 47400;
const results = [];
const check = (name, ok, extra = '') => { results.push(ok); console.log(`CHECK ${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  // 更新伺服器
  const upd = http.createServer((q, r) => { const f = path.join(W, 'upd', path.basename(q.url)); if (fs.existsSync(f)) { r.end(fs.readFileSync(f)); } else { r.statusCode = 404; r.end(); } }).listen(UPORT);
  const env = { ...process.env, FIRE_PORT: String(PORT), FIRE_HOME: path.join(W, 'home'), FIRE_UPDATE_BASE: `http://127.0.0.1:${UPORT}/` };
  const start = () => { const p = spawn(BIN, [], { env }); p.stdout.on('data', d => process.stdout.write('[srv] ' + d)); p.stderr.on('data', d => process.stdout.write('[srv!] ' + d)); return p; };
  let srv = start(); await sleep(800);

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  let pick = path.join(W, 'root');
  await page.route('**/api/pickdir', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ path: pick }) }));
  const base = `http://127.0.0.1:${PORT}/`;

  // 1. 第一次開啟：找不到系統資料夾 → 選一次
  await page.goto(base); await sleep(800);
  check('首次開啟顯示選資料夾畫面', await page.isVisible('button:has-text("選擇系統資料夾")'));
  check('版本號 v' + CUR, (await page.textContent('#appVer')) === 'v' + CUR);
  await page.click('button:has-text("選擇系統資料夾")'); await sleep(1500);
  check('選好後進入主畫面', await page.isVisible('#layout'));
  check('建立 系統設定.json', fs.existsSync(path.join(W, 'root', '系統設定.json')));
  const cfg = JSON.parse(fs.readFileSync(path.join(W, 'home', 'config.json'), 'utf8'));
  check('記住系統資料夾', cfg.root === path.join(W, 'root'));

  // 2. 更新提示
  await sleep(1500);
  check('出現更新提示 v' + NEXT, await page.isVisible('#updBar') && (await page.textContent('#updBar')).includes('v' + NEXT));

  // 3. 重新開啟：直接進入，不用再選
  await page.reload(); await sleep(1500);
  check('重新開啟自動進入主畫面', await page.isVisible('#layout') && !(await page.isVisible('button:has-text("選擇系統資料夾")')));
  const tplCount = await page.evaluate(() => S.tplFiles.length);
  check('讀到模板（含竣工查驗子資料夾 8 個）', tplCount === 16 && await page.evaluate(() => S.tplFiles.filter(f => f.name.startsWith('竣工查驗/')).length === 8), `(${tplCount})`);
  const t0 = await page.evaluate(() => S.tplFiles[0]);
  check('模板修改時間正確', Math.abs(t0.lastModified - fs.statSync(path.join(W, 'root', 'templates', t0.name)).mtimeMs) < 2, t0.name);

  // 3b. 產出前在預覽上改字
  await page.evaluate(() => { setPvStep(PV.steps.findIndex(x => x.docs.some(cd => cd.doc.id === 'd08'))); });
  await sleep(500);
  await page.click('#pvpane .pvtabs button:has-text("委託書")');
  await page.waitForSelector('#pvbody p[data-pi]', { timeout: 10000 });
  check('預覽段落可點選修改', (await page.$$('#pvbody p[data-pi]')).length >= 3);
  check('預覽沒有殘留段落編號', !(await page.textContent('#pvbody')).includes(''));
  await page.click('#pvbody p[data-pi]:has-text("工程名稱")');
  await page.waitForSelector('.modal textarea');
  const orig = await page.inputValue('.modal textarea');
  check('編輯框顯示模板原文（含 {欄位}）', orig === '工程名稱：{工程名稱}　地址：{建築地址}', orig);
  await page.fill('.modal textarea', '本案名稱：{工程名稱');
  await page.click('.modal .btn.primary:has-text("套用")'); await sleep(300);
  check('大括號不成對會提醒', (await page.textContent('.modal .ederr')).includes('不成對'));
  await page.fill('.modal textarea', '本案名稱：{工程名稱}　地址：{建築地址}');
  await page.click('.modal .btn.primary:has-text("套用")');
  await page.waitForSelector('#pvbody p.pved', { timeout: 10000 });
  check('預覽立即顯示修改後文字', (await page.textContent('#pvbody p.pved')).includes('本案名稱：'));
  check('顯示已修改段數', (await page.textContent('#pvedits')).includes('1 段'));

  // 4. 產出文件
  await page.fill('#userName', '測試員'); await page.dispatchEvent('#userName', 'change');
  pick = path.join(W, 'case');
  await page.evaluate(() => {
    for (const f of S.settings.fields) S.cs.values[f.name] = S.cs.values[f.name] || ('測' + f.name);
    S.cs.values['工程名稱'] = '城市倉儲新建工程'; S.cs.abbr = '城市倉儲';
    for (const d of S.settings.docs) S.cs.docChoices[d.id] = { include: !d.checklist, tpl: 0 };
    if (!document.querySelector('#checkResult')) document.body.append(Object.assign(document.createElement('div'), { id: 'checkResult' }));
    window.__gen = generate();
  });
  for (let i = 0; i < 6; i++) { // 依序按掉確認視窗，直到出現產出結果
    await sleep(800);
    if (await page.isVisible('.modal .hd:has-text("產出結果")')) break;
    const b = await page.$('.modal .ft .btn.primary'); if (b) await b.click();
  }
  const resultText = await page.textContent('.modal').catch(() => '');
  check('出現產出結果', resultText.includes('產出結果'));
  check('結果有「開啟資料夾」按鈕', await page.isVisible('.modal button:has-text("開啟資料夾")'));
  await page.click('.modal button:has-text("關閉")');
  const outs = fs.readdirSync(path.join(W, 'case'));
  console.log('case files:', outs.join(' | '));
  check('產出 5 份 Word', outs.filter(f => f.endsWith('.docx')).length === 5);
  check('產出 案件資料.json、不再產出用印檢查表', outs.includes('案件資料.json') && !outs.includes('用印檢查表.html'));
  check('沒有留下暫存檔', !outs.some(f => f.includes('.tmp')));
  const wt = outs.find(f => f.includes('委託書'));
  const xml = require('child_process').execSync(`unzip -p "${path.join(W, 'case', wt)}" word/document.xml`).toString();
  check('Word 內容已帶入資料', xml.includes('城市倉儲新建工程') && !xml.includes('{工程名稱}'), wt);
  check('Word 套用修改的文字', xml.includes('本案名稱：') && !xml.includes('工程名稱：城市'));
  check('其他段落維持原樣（粗體、定位點）', xml.includes('<w:tab/>') && xml.includes('<w:b/>'));
  const sq = require('child_process').execSync(`unzip -p "${path.join(W, 'case', outs.find(f => f.includes('申請書')))}" word/document.xml`).toString();
  check('其他文件不受影響', sq.includes('工程名稱：') && !sq.includes('本案名稱'));
  const rec = JSON.parse(fs.readFileSync(path.join(W, 'case', '案件資料.json'), 'utf8'));
  check('案件資料記住修改內容', Object.values(rec.edits.d08.paras).includes('本案名稱：{工程名稱}　地址：{建築地址}'));

  // 4b. 另存為模板版本
  await page.evaluate(() => { setPvStep(PV.steps.findIndex(x => x.docs.some(cd => cd.doc.id === 'd08'))); PV.doc = 'd08'; buildPvPane(); });
  await page.waitForSelector('#pvedits button:has-text("另存為模板版本")', { timeout: 10000 });
  await page.click('#pvedits button:has-text("另存為模板版本")');
  await page.fill('.modal input', '倉儲用');
  await page.click('.modal .btn.primary:has-text("存檔")'); await sleep(2500);
  const vf = path.join(W, 'root', 'templates', '委託書_倉儲用_template.docx');
  check('另存的模板檔已建立', fs.existsSync(vf));
  const vx = fs.existsSync(vf) ? require('child_process').execSync(`unzip -p "${vf}" word/document.xml`).toString() : '';
  check('另存的模板保留 {欄位}', vx.includes('本案名稱：{工程名稱}') && !vx.includes('城市倉儲'));
  const st2 = JSON.parse(fs.readFileSync(path.join(W, 'root', '系統設定.json'), 'utf8'));
  const d08 = st2.docs.find(d => d.id === 'd08');
  check('新版本出現在版本選單', d08.templates.some(t => t.label === '倉儲用' && t.file === '委託書_倉儲用_template.docx'));
  check('版本紀錄有寫來源', (st2.templates['委託書_倉儲用_template.docx'].history[0].note || '').includes('另存'));
  const after = await page.evaluate(() => ({ tpl: S.cs.docChoices.d08.tpl, ed: !!S.cs.edits.d08 }));
  check('案件改用新版本、修改已併入', after.tpl === 1 && !after.ed, JSON.stringify(after));
  await sleep(1200);
  check('新版本預覽沒有修改標記', (await page.$$('#pvbody p.pved')).length === 0 && (await page.textContent('#pvbody')).includes('本案名稱：'));

  // 4c. 我的案件：產出後自動記錄、修正後只重新產出受影響的文件
  const logF = path.join(W, 'root', '案件紀錄', '測試員.json');
  check('產出後記入「我的案件」', fs.existsSync(logF) && JSON.parse(fs.readFileSync(logF, 'utf8')).cases.length === 1);
  check('產出後進入修正模式', await page.isVisible('.editbar') && await page.isVisible('button:has-text("重新產出…")'));
  const t01 = fs.statSync(path.join(W, 'case', '01城市倉儲-圖說審查申請書.docx')).mtimeMs;
  await page.evaluate(() => { S.cs.values['受託人電話'] = '04-1234-5678'; saveDraft(); window.__gen = generate(); });
  for (let i = 0; i < 6; i++) {
    await sleep(700);
    if (await page.isVisible('.modal .hd:has-text("重新產出・")')) break;
    const b = await page.$('.modal .ft .btn.primary'); if (b) await b.click();
  }
  const rg = await page.textContent('.modal').catch(() => '');
  check('列出修改內容', rg.includes('受託人電話') && rg.includes('04-1234-5678'));
  const checked = await page.$$eval('.modal tbody input[type=checkbox]', a => a.map(x => x.checked));
  check('只預選受影響的文件', checked.filter(Boolean).length === 1 && checked.length === 5, JSON.stringify(checked));
  await page.click('.modal .btn.primary:has-text("重新產出勾選的文件")');
  await page.waitForSelector('.modal .hd:has-text("重新產出結果")', { timeout: 10000 });
  await page.click('.modal button:has-text("關閉")');
  const old = fs.readdirSync(path.join(W, 'case', '_舊版'));
  const oldFiles = old.length ? fs.readdirSync(path.join(W, 'case', '_舊版', old[0])) : [];
  check('舊檔備份到 _舊版', oldFiles.includes('08城市倉儲-委託書.docx') && oldFiles.includes('案件資料.json'), oldFiles.join(','));
  const nx = require('child_process').execSync(`unzip -p "${path.join(W, 'case', '08城市倉儲-委託書.docx')}" word/document.xml`).toString();
  check('重新產出的文件有新資料', nx.includes('04-1234-5678') && nx.includes('本案名稱：'));
  check('沒受影響的文件沒有重新產出', fs.statSync(path.join(W, 'case', '01城市倉儲-圖說審查申請書.docx')).mtimeMs === t01);
  const rec2 = JSON.parse(fs.readFileSync(path.join(W, 'case', '案件資料.json'), 'utf8'));
  check('記錄修改歷程', rec2.history.length === 1 && rec2.history[0].changes.some(c => c.label === '受託人電話' && c.to === '04-1234-5678') && rec2.history[0].by === '測試員');
  check('其他文件的產出紀錄保留', rec2.outputs.length === 5 && rec2.outputs.find(o => o.docId === 'd08').revisedAt && !rec2.outputs.find(o => o.docId === 'd01').revisedAt);
  check('案件清單更新修正次數', JSON.parse(fs.readFileSync(logF, 'utf8')).cases[0].revisions === 1);

  // 4d. 清空後從「我的案件」打開
  await page.evaluate(() => { endEditing(); S.cs = blankCase(); saveDraft(); S.tab = 'cases'; render(); });
  await page.waitForSelector('#main tbody tr', { timeout: 5000 });
  check('案件清單列出案件', (await page.textContent('#main tbody')).includes('城市倉儲新建工程'));
  await page.fill('#main input[type=text]', '找不到的字'); await sleep(200);
  check('搜尋可以篩選', (await page.$$('#main tbody tr')).length === 0);
  await page.fill('#main input[type=text]', '倉儲'); await sleep(200);
  await page.click('#main tbody button:has-text("打開修正")');
  await page.click('.modal .btn.primary:has-text("打開")'); await sleep(1200);
  const reo = await page.evaluate(() => ({ tab: S.tab, tel: S.cs.values['受託人電話'], ed: !!S.editing, y: S.cs.values['年份'] }));
  check('打開後資料帶回、進入修正模式', reo.tab === 'gen' && reo.tel === '04-1234-5678' && reo.ed && await page.isVisible('.editbar'), JSON.stringify(reo));
  await page.evaluate(() => { S.cs.values['年份'] = '100'; saveDraft(); }); await sleep(300);
  await page.reload(); await sleep(1500);
  const rl = await page.evaluate(() => ({ ed: !!S.editing, y: S.cs.values['年份'] }));
  check('重開程式仍在修正模式、日期不會被改成今天', rl.ed && rl.y === '100', JSON.stringify(rl));

  // 4e. 資料檢查表「不須」自動排除；圖審所需文件條件標記；□■ 字型
  await page.evaluate(() => { endEditing(); S.tab = 'gen'; S.cs.docChoices.d00 = { include: true, tpl: 0 }; S.cs.cl[8] = '不須'; saveDraft(); render(); }); await sleep(600);
  const ex = await page.evaluate(() => ({ inc: caseDocs().find(x => x.doc.id === 'd08').include, by: caseDocs().find(x => x.doc.id === 'd08').byCl,
    tel: [...document.querySelectorAll('#main label.f span')].some(x => x.textContent.includes('受託人電話')),
    stepTitles: [...document.querySelectorAll('.card.step h3')].map(x => x.textContent) }));
  check('檢查表「不須」的文件不產出', ex.by && !ex.inc);
  check('專用欄位隱藏', !ex.tel);
  check('資料檢查表排在第 2 步', (ex.stepTitles[1] || '').includes('資料檢查表'), ex.stepTitles.join(' / '));
  check('最後一步顯示「不須」', (await page.textContent('#main')).includes('不須'));
  const cond = await page.evaluate(async () => {
    S.settings.docs.push({ id: 'd90', no: -1, name: '圖審所需文件', stamps: [], templates: [{ label: '標準版', file: '圖審所需文件_template.docx' }] });
    catById(S.cs.category).docIds.push('d90'); await saveSettingsNow(); await scanTemplates();
    const run = async () => { const cd = caseDocs().find(x => x.doc.id === 'd90');
      const f = await readFile(await getSub(S.root, TPL_DIR), cd.file);
      const blob = await fillTemplate(await f.arrayBuffer(), resolver(cd), { cond: condEval });
      const pkg = await loadDocx(await blob.arrayBuffer());
      return { text: bodyParas(pkg).map(p => paraTexts(p).map(t => t.textContent).join('')).filter(Boolean).join('|'), rows: wEls(pkg.parts.find(x => x.name === 'word/document.xml').doc, 'tr').length, name: fileName(cd.doc.no, S.cs.abbr, cd.doc.name, '.docx'), steps: caseSteps().map(s => s.title) }; };
    S.cs.checks['新建'] = false; S.cs.checks['增建'] = false; const a = await run();
    S.cs.cl[8] = '有'; S.cs.checks['增建'] = true; const b = await run();
    S.cs.checks['新建'] = true; const c = await run(); S.cs.checks['新建'] = false;
    return { a, b, c, warn: S.tplInfo['圖審所需文件_template.docx'].warnings, fields: Object.keys(S.tplInfo['圖審所需文件_template.docx'].fields) };
  });
  check('條件不符的行被刪除', !cond.a.text.includes('委託書') && !cond.a.text.includes('核准函'), cond.a.text);
  check('條件符合的行保留、標記移除', cond.b.text.includes('■委託書') && cond.b.text.includes('■核准函') && !cond.b.text.includes('列:'), cond.b.text);
  check('整列刪除、自動編號接續', cond.b.rows === 1 && cond.b.text.includes('1、業主用印文件') && cond.b.text.includes('2、結尾') && !cond.b.text.includes('電機'), cond.b.text);
  check('條件標記不會變成表單欄位', cond.fields.length === 0 && cond.warn.length === 0, JSON.stringify(cond));
  check('排除條件：沒勾新建才列出', cond.b.text.includes('■使用執照') && !cond.c.text.includes('■使用執照') && cond.c.text.includes('■委託書'), cond.c.text);
  check('檔名不加項次編號', cond.b.name === '城市倉儲-圖審所需文件.docx', cond.b.name);
  check('沒有新欄位的文件不另開步驟', !cond.b.steps.some(t => t.includes('圖審所需文件')), cond.b.steps.join(' / '));
  const hint = require('child_process').execSync(`unzip -p "${path.join(W, 'case', '01城市倉儲-圖說審查申請書.docx')}" word/document.xml`).toString();
  check('□■ 設定為中文字型顯示', /<w:r>(?:(?!<\/w:r>).)*w:hint="eastAsia"(?:(?!<\/w:r>).)*[□■]/s.test(hint));

  // 4f. 圖審所需文件在資料檢查表那一步預覽
  await page.evaluate(() => { S.cs.docChoices.d00 = { include: true, tpl: 0 }; saveDraft(); render(); }); await sleep(500);
  const pvTabs = await page.evaluate(() => { const i = PV.steps.findIndex(x => x.title === '資料檢查表'); return i >= 0 ? PV.steps[i].docs.map(cd => cd.doc.name) : []; });
  check('資料檢查表那一步可以預覽圖審所需文件', pvTabs.includes('資料檢查表') && pvTabs.includes('圖審所需文件'), pvTabs.join(','));

  // 4g. 存檔：資料不齊也能存到「我的案件」，之後繼續填，產出後同一筆變成已產出
  pick = path.join(W, 'case2'); fs.mkdirSync(pick, { recursive: true });
  await page.evaluate(() => { endEditing(); S.cs = blankCase(); selectCategory(S.settings.categories[0].id); S.cs.abbr = '草稿案'; S.cs.values['工程名稱'] = '草稿測試工程'; saveDraft(); render(); });
  await sleep(400);
  await page.click('#main button:has-text("存檔")'); await sleep(800);
  const lg1 = JSON.parse(fs.readFileSync(logF, 'utf8')).cases.find(c => c.abbr === '草稿案');
  check('沒產出也能存到我的案件', lg1 && lg1.status === 'draft' && lg1.draft.values['工程名稱'] === '草稿測試工程', JSON.stringify(lg1 && lg1.status));
  check('顯示草稿標示', await page.isVisible('.editbar:has-text("草稿")'));
  await page.evaluate(() => { S.cs.values['受託人電話'] = '02-0000-0000'; saveDraft(); });
  await page.click('#main button:has-text("存檔")'); await sleep(800);
  const lgN = JSON.parse(fs.readFileSync(logF, 'utf8')).cases.filter(c => c.abbr === '草稿案');
  check('再次存檔更新同一筆', lgN.length === 1 && lgN[0].draft.values['受託人電話'] === '02-0000-0000');
  await page.evaluate(() => { endEditing(); S.cs = blankCase(); saveDraft(); S.tab = 'cases'; render(); });
  await page.waitForSelector('#main tbody tr');
  check('清單顯示「未產出（草稿）」', (await page.textContent('#main tbody')).includes('未產出（草稿）'));
  await page.fill('#main input[type=text]', '草稿案'); await sleep(200);
  await page.click('#main tbody button:has-text("繼續填寫")'); await page.click('.modal .btn.primary:has-text("打開")'); await sleep(800);
  const dr = await page.evaluate(() => ({ tel: S.cs.values['受託人電話'], d: !!S.drafting, e: !!S.editing }));
  check('打開草稿可以繼續填', dr.tel === '02-0000-0000' && dr.d && !dr.e, JSON.stringify(dr));
  await page.evaluate(() => { for (const f of S.settings.fields) S.cs.values[f.name] = S.cs.values[f.name] || ('測' + f.name); for (const d of S.settings.docs) S.cs.docChoices[d.id] = { include: !d.checklist, tpl: 0 }; saveDraft(); window.__gen = generate(); });
  for (let i = 0; i < 6; i++) { await sleep(700); if (await page.isVisible('.modal .hd:has-text("產出結果")')) break; const b = await page.$('.modal .ft .btn.primary'); if (b) await b.click(); }
  check('產出結果沒有列印用印檢查表按鈕', !(await page.isVisible('.modal button:has-text("用印")')));
  await page.click('.modal button:has-text("關閉")');
  const lgD = JSON.parse(fs.readFileSync(logF, 'utf8')).cases.filter(c => c.abbr === '草稿案');
  check('產出後同一筆變成已產出', lgD.length === 1 && lgD[0].status === 'done' && !lgD[0].draft && lgD[0].folder === 'case2', JSON.stringify(lgD.map(x => x.status + '/' + x.folder)));
  // 已產出案件：存檔不動 Word，下次打開接續存檔內容
  const m0 = fs.statSync(path.join(W, 'case2', '08草稿案-委託書.docx')).mtimeMs;
  await page.evaluate(() => { S.cs.values['受託人電話'] = '03-1111-1111'; saveDraft(); });
  await page.click('#main button:has-text("存檔")'); await sleep(800);
  const lgE = JSON.parse(fs.readFileSync(logF, 'utf8')).cases.find(c => c.abbr === '草稿案');
  check('已產出案件存檔不動 Word', lgE.draft && lgE.draft.values['受託人電話'] === '03-1111-1111' && fs.statSync(path.join(W, 'case2', '08草稿案-委託書.docx')).mtimeMs === m0);
  await page.evaluate(() => { endEditing(); S.cs = blankCase(); saveDraft(); S.tab = 'cases'; render(); });
  await page.waitForSelector('#main tbody tr'); await page.fill('#main input[type=text]', '草稿案'); await sleep(200);
  check('清單標示有未重新產出的修改', (await page.textContent('#main tbody')).includes('未重新產出'));
  await page.click('#main tbody button:has-text("打開修正")'); await page.click('.modal .btn.primary:has-text("打開")'); await sleep(800);
  const de = await page.evaluate(() => ({ tel: S.cs.values['受託人電話'], e: !!S.editing }));
  check('打開時接續存檔內容', de.tel === '03-1111-1111' && de.e, JSON.stringify(de));
  // 刪除草稿
  await page.evaluate(() => { endEditing(); S.cs = blankCase(); selectCategory(S.settings.categories[0].id); S.cs.abbr = '要刪的'; S.tab = 'gen'; saveDraft(); render(); }); await sleep(300);
  await page.click('#main button:has-text("存檔")'); await sleep(800);
  await page.evaluate(() => { S.tab = 'cases'; render(); }); await page.waitForSelector('#main tbody tr');
  await page.fill('#main input[type=text]', '要刪的'); await sleep(200);
  await page.click('#main tbody button:has-text("刪除")'); await page.click('.modal .btn.primary:has-text("刪除")'); await sleep(800);
  check('可以刪除草稿', !JSON.parse(fs.readFileSync(logF, 'utf8')).cases.some(c => c.abbr === '要刪的'));
  await page.evaluate(() => { endEditing(); S.cs = blankCase(); saveDraft(); });

  // 5. 掃描檔：讀、寫、刪、同資料夾判斷
  const r5 = await page.evaluate(async (dir) => {
    const d = new NDir(dir), out = new NDir(dir + '/out');
    const list = await listFiles(d, /\.pdf$/i);
    const f = await readFile(d, list[0]);
    const sub = await getSub(d, 'out', true);
    await writeFile(sub, '08城市倉儲-委託書.pdf', f);
    await d.removeEntry(list[1]);
    let nf = false; try { await d.getFileHandle('不存在.pdf'); } catch (e) { nf = e.name === 'NotFoundError'; }
    return { list, type: f.type, size: f.size, same: await d.isSameEntry(new NDir(dir + '/')), diff: await d.isSameEntry(out), nf };
  }, path.join(W, 'scan'));
  check('掃描檔清單', r5.list.length === 2, JSON.stringify(r5));
  check('PDF 類型正確（可預覽）', r5.type === 'application/pdf');
  check('另存改名', fs.existsSync(path.join(W, 'scan', 'out', '08城市倉儲-委託書.pdf')));
  check('刪除原檔', !fs.existsSync(path.join(W, 'scan', 'scan1.pdf')));
  check('同資料夾判斷', r5.same && !r5.diff);
  check('找不到檔案回報正確', r5.nf);

  // 5b. PDF 編輯：合併、拖曳排序、旋轉、標註、匯出、編輯紀錄
  {
    const { execFileSync } = require('child_process');
    const order = () => page.evaluate(() => PE.pages.map(p => p.src ? PE.srcs[p.src].name.replace('.pdf', '') + (p.idx + 1) : 'blank'));
    await page.click('nav button:has-text("PDF 編輯")');
    await page.waitForSelector('.pe-empty');
    check('PDF 編輯：顯示拖放區', await page.isVisible('.pe-empty'));
    let fc = page.waitForEvent('filechooser'); await page.click('.pe-empty button:has-text("選擇 PDF 檔")');
    await (await fc).setFiles([path.join(W, 'pdf/A.pdf'), path.join(W, 'pdf/B.pdf')]);
    await page.waitForFunction(() => document.querySelectorAll('.pe-card').length === 3, null, { timeout: 20000 });
    await page.waitForFunction(() => document.querySelectorAll('.pe-card .pe-thumb canvas').length === 3, null, { timeout: 20000 });
    check('PDF 編輯：合併兩個檔共 3 頁且縮圖顯示', (await order()).join() === 'A1,A2,B1', (await order()).join());
    const bDims = await page.evaluate(() => peDims(PE.pages[2]));
    check('PDF 編輯：原本有旋轉的頁面方向正確', bDims.W > bDims.H && bDims.t === 90, JSON.stringify(bDims));
    // 拖曳第 3 張到最前面
    const cards = await page.$$('.pe-card .pe-thumb');
    const b3 = await cards[2].boundingBox(), b1 = await cards[0].boundingBox();
    await page.mouse.move(b3.x + b3.width / 2, b3.y + b3.height / 2); await page.mouse.down();
    await page.mouse.move(b3.x + b3.width / 2 - 20, b3.y + 40, { steps: 4 });
    await page.mouse.move(b1.x + 10, b1.y + b1.height / 2, { steps: 8 }); await sleep(100);
    check('PDF 編輯：拖曳時出現插入位置', await page.isVisible('.pe-ins'));
    await page.mouse.up(); await sleep(400);
    check('PDF 編輯：拖曳調整順序', (await order()).join() === 'B1,A1,A2', (await order()).join());
    // 旋轉、刪除、復原
    await page.hover('.pe-card >> nth=1'); await page.click('.pe-card >> nth=1 >> button[title="向右轉"]'); await sleep(300);
    check('PDF 編輯：旋轉頁面', await page.evaluate(() => PE.pages[1].rot) === 90);
    await page.click('.pe-card >> nth=2'); await page.keyboard.press('Delete'); await sleep(300);
    check('PDF 編輯：刪除頁面', (await order()).join() === 'B1,A1');
    await page.keyboard.press('Control+z'); await sleep(400);
    check('PDF 編輯：復原刪除', (await order()).join() === 'B1,A1,A2');
    await page.click('.pe-card >> nth=2'); await page.click('button[title="在選取頁後插入空白頁"]'); await sleep(300);
    check('PDF 編輯：插入空白頁', (await order()).join() === 'B1,A1,A2,blank');
    // 標註：在第 3 頁（A2）上畫
    await page.dblclick('.pe-card >> nth=2'); await page.waitForSelector('.pe-page'); await sleep(300);
    await page.evaluate(() => { PE.zoom = 0.8; PE.scrollTo = PE.pages[2].id; peRender(); }); await sleep(800);
    const ov = await page.$('.pe-page >> nth=2 >> .pe-ov');
    await ov.scrollIntoViewIfNeeded(); await sleep(300);
    const z = await page.evaluate(() => PE.zoom);
    const at = async (x, y) => { const b = await ov.boundingBox(); return [b.x + x * z, b.y + y * z]; };
    const drag = async (tool, x1, y1, x2, y2) => {
      await page.click(`.pe-tb [data-tool="${tool}"]`);
      const [a, b] = await at(x1, y1), [c, d] = await at(x2, y2);
      await page.mouse.move(a, b); await page.mouse.down(); await page.mouse.move((a + c) / 2, (b + d) / 2, { steps: 3 }); await page.mouse.move(c, d, { steps: 3 }); await page.mouse.up(); await sleep(100);
    };
    await drag('rect', 60, 100, 260, 180);
    await drag('cloud', 300, 100, 500, 200);
    await page.click('.pe-tb [data-tool="ellipse"]'); await page.click('.pe-tb button[title="虛線"]');
    await drag('ellipse', 60, 250, 200, 330);
    await drag('arrow', 300, 300, 450, 380);
    await drag('pen', 80, 450, 200, 520);
    await drag('hl', 80, 600, 300, 600);
    const n1 = await page.evaluate(() => PE.pages[2].anns.length);
    check('PDF 編輯：畫出框線、雲朵線、圓圈、箭頭、手寫、螢光筆', n1 === 6, String(n1));
    check('PDF 編輯：圓圈為虛線', await page.evaluate(() => PE.pages[2].anns[2].type === 'ellipse' && PE.pages[2].anns[2].dash === 'dash'));
    await page.click('.pe-tb [data-tool="text"]');
    const [tx, ty] = await at(300, 470); await page.mouse.click(tx, ty);
    await page.waitForSelector('.pe-ta'); await page.keyboard.type('消防測試 ABC'); await page.keyboard.press('Escape'); await sleep(200);
    const txt = await page.evaluate(() => PE.pages[2].anns.find(a => a.type === 'text'));
    check('PDF 編輯：文字框輸入中文', txt && txt.text === '消防測試 ABC', JSON.stringify(txt && txt.text));
    check('PDF 編輯：文字顯示在頁面上', (await page.textContent('.pe-page >> nth=2 >> .pe-ov')).includes('消防測試'));
    // 選取並移動框線
    await page.click('.pe-tb [data-tool="select"]');
    const [ma, mb] = await at(60, 140), [mc, md] = await at(90, 160);
    await page.mouse.move(ma, mb); await page.mouse.down(); await page.mouse.move(mc, md, { steps: 5 }); await page.mouse.up(); await sleep(100);
    const r0 = await page.evaluate(() => PE.pages[2].anns[0]);
    check('PDF 編輯：拖曳移動標註', Math.abs(r0.x - 90) < 3 && Math.abs(r0.y - 120) < 3, `${r0.x},${r0.y}`);
    await page.click('.pe-tb button[title="顏色"] >> nth=1'); await sleep(100);
    check('PDF 編輯：改選取標註的顏色', await page.evaluate(() => PE.pages[2].anns[0].color) === '#1a5fd0');
    await page.click('.pe-tb button[title="顏色"] >> nth=0');
    // 橡皮擦刪手寫，再復原
    await page.click('.pe-tb [data-tool="eraser"]');
    const pen = await page.evaluate(() => PE.pages[2].anns.find(a => a.type === 'pen').pts[1]);
    const [ex, ey] = await at(pen[0], pen[1]); await page.mouse.click(ex, ey); await sleep(150);
    check('PDF 編輯：橡皮擦刪除', await page.evaluate(() => PE.pages[2].anns.length) === 6);
    await page.keyboard.press('Control+z'); await sleep(300);
    check('PDF 編輯：復原橡皮擦', await page.evaluate(() => PE.pages[2].anns.length) === 7);
    // 在旋轉過的第 2 頁畫一個框
    const ov2 = await page.$('.pe-page >> nth=1 >> .pe-ov'); await ov2.scrollIntoViewIfNeeded(); await sleep(200);
    { const b = await ov2.boundingBox(); await page.click('.pe-tb [data-tool="rect"]');
      await page.mouse.move(b.x + 100 * z, b.y + 100 * z); await page.mouse.down(); await page.mouse.move(b.x + 250 * z, b.y + 200 * z, { steps: 4 }); await page.mouse.up();  }
    // 匯出
    pick = path.join(W, 'pdfout');
    await page.click('#peExport'); await page.waitForSelector('.modal .pe-name');
    check('PDF 編輯：匯出視窗可以填檔名', (await page.inputValue('.modal .pe-name')).length > 0);
    await page.fill('.modal .pe-name', '測試合併');
    await page.click('.modal button:has-text("選擇資料夾並匯出")');
    await page.waitForSelector('.modal .hd:has-text("匯出完成")', { timeout: 30000 });
    const outPdf = path.join(W, 'pdfout', '測試合併.pdf');
    check('PDF 編輯：匯出 PDF 與編輯紀錄', fs.existsSync(outPdf) && fs.existsSync(path.join(W, 'pdfout', '測試合併.pdfedit')));
    await page.click('.modal button:has-text("關閉")');
    const T = await page.evaluate(() => { const a = PE.pages[2].anns.find(a => a.type === 'text'); return { ...a, th: peTextH(a) }; });
    const boxes = [[2, 88, 118, 6, 64], [2, T.x, T.y, T.w, T.th], [1, 98, 98, 4, 104], [2, 400, 700, 100, 80]];
    const res = JSON.parse(execFileSync('python3', [path.join(__dirname, 'pdf_check.py'), outPdf, JSON.stringify(boxes)]).toString());
    check('PDF 編輯：匯出頁數與順序', res.pages === 4 && res.text[0].includes('B1') && res.text[1].includes('A1') && res.text[2].includes('A2'), JSON.stringify(res.text));
    check('PDF 編輯：匯出保留旋轉', res.rot[0] === 90 && res.rot[1] === 90 && res.rot[2] === 0, JSON.stringify(res.rot));
    check('PDF 編輯：框線印在正確位置', res.boxes[0].red > 50, JSON.stringify(res.boxes[0]));
    check('PDF 編輯：中文字印在文字框內', res.boxes[1].red > 100, JSON.stringify(res.boxes[1]));
    check('PDF 編輯：旋轉頁上的框線位置正確', res.boxes[2].red > 50, JSON.stringify(res.boxes[2]));
    check('PDF 編輯：沒有標註的地方是空白', res.boxes[3].red === 0 && res.boxes[3].dark === 0, JSON.stringify(res.boxes[3]));
    // 清除後重新開啟編輯紀錄
    const before = await page.evaluate(() => JSON.stringify(PE.pages.map(p => [p.rot, p.anns.length])));
    await page.click('#peReset'); await sleep(200);
    if (await page.isVisible('.modal')) await page.click('.modal .btn.primary');
    await page.waitForSelector('.pe-empty');
    await page.evaluate(() => { window.showOpenFilePicker = undefined; }); // 走一般選檔
    fc = page.waitForEvent('filechooser'); await page.click('.pe-empty button:has-text("開啟編輯紀錄")');
    fs.copyFileSync(path.join(W, 'pdfout', '測試合併.pdfedit'), path.join(W, 'pdf', 'reopen.pdfedit')); // 測試工具無法上傳中文檔名
    await (await fc).setFiles(path.join(W, 'pdf', 'reopen.pdfedit'));
    await page.waitForFunction(() => document.querySelectorAll('.pe-card .pe-thumb canvas').length === 4, null, { timeout: 20000 });
    const after = await page.evaluate(() => JSON.stringify(PE.pages.map(p => [p.rot, p.anns.length])));
    check('PDF 編輯：開啟編輯紀錄還原頁面與標註', before === after && (await order()).join() === 'B1,A1,A2,blank', after);
    check('PDF 編輯：編輯紀錄保留檔名', (await page.evaluate(() => PE.name)) === '測試合併');

    // 5c. v2.1：刪除原有圖片、清除原有註解、文字格式、插入圖片、印章庫
    await page.click('#peReset'); await sleep(200);
    if (await page.isVisible('.modal')) await page.click('.modal .btn.primary');
    await page.waitForSelector('.pe-empty');
    fc = page.waitForEvent('filechooser'); await page.click('.pe-empty button:has-text("選擇 PDF 檔")');
    await (await fc).setFiles(path.join(W, 'pdf/C.pdf'));
    await page.waitForFunction(() => PE.pages.length === 1);
    await page.click('#peStripAnn'); await page.waitForSelector('.modal .hd:has-text("清除原有註解")');
    check('PDF 編輯：找到原有註解', (await page.textContent('.modal .bd')).includes('2 個註解'), await page.textContent('.modal .bd'));
    await page.click('.modal .btn.primary'); await sleep(300);
    check('PDF 編輯：清除原有註解', await page.evaluate(() => PE.pages[0].noAnn === true));
    await page.dblclick('.pe-card >> nth=0'); await page.waitForSelector('.pe-page'); await sleep(300);
    await page.evaluate(() => { PE.zoom = 0.8; peRender(); }); await sleep(800);
    const ovC = await page.$('.pe-page >> nth=0 >> .pe-ov'); const zc = await page.evaluate(() => PE.zoom);
    const atC = async (x, y) => { const b = await ovC.boundingBox(); return [b.x + x * zc, b.y + y * zc]; };
    await page.click('.pe-tb [data-tool="objdel"]'); await page.waitForSelector('.pe-obj');
    const objs = await page.evaluate(() => peObjList(PE.pages[0]).filter(o => o.kind === 'img').map(o => [o.k, Math.round(o.x), Math.round(o.y), Math.round(o.w), Math.round(o.h)]));
    check('PDF 編輯：找到頁面上的 3 張圖片（含子圖層裡的）', objs.length === 3, JSON.stringify(objs));
    // C.pdf：紅圖 (100,742)-(200,842)→畫面 y=0..100；綠圖在子圖層 (100,500)
    { const [x, y] = await atC(150, 75); await page.mouse.click(x, y); await sleep(300); }
    check('PDF 編輯：點一下選取圖片（出現紅色標示）', await page.evaluate(() => PE.objSel && PE.objSel.keys.size === 1) && !!(await page.$('.pe-os.sel')));
    await page.keyboard.down('Shift'); { const [x, y] = await atC(150, 292); await page.mouse.click(x, y); await sleep(300); } await page.keyboard.up('Shift');
    check('PDF 編輯：Shift 加選第二張圖片', await page.evaluate(() => PE.objSel && PE.objSel.keys.size === 2));
    await page.keyboard.press('Delete'); await sleep(500);
    check('PDF 編輯：按 Delete 刪除選取的兩張圖片', await page.evaluate(() => (PE.pages[0].del || []).length) === 2 && await page.evaluate(() => !PE.objSel), JSON.stringify(await page.evaluate(() => PE.pages[0].del)));
    check('PDF 編輯：刪除後剩 1 張可選', await page.evaluate(() => peObjList(PE.pages[0]).filter(o => o.kind === 'img').length) === 1);
    await page.keyboard.press('Control+z'); await sleep(300);
    check('PDF 編輯：復原刪除圖片', await page.evaluate(() => (PE.pages[0].del || []).length) === 0);
    await page.keyboard.press('Control+y'); await sleep(300);
    check('PDF 編輯：重做刪除圖片', await page.evaluate(() => (PE.pages[0].del || []).length) === 2);
    // 文字格式
    await page.click('.pe-tb [data-tool="text"]');
    { const [x, y] = await atC(300, 600); await page.mouse.click(x, y); }
    await page.waitForSelector('.pe-ta'); await page.keyboard.type('粗體置中'); await page.keyboard.press('Escape'); await sleep(200);
    await page.click('.pe-tb [data-tool="select"]');
    { const t = await page.evaluate(() => PE.pages[0].anns.find(a => a.type === 'text')); const [x, y] = await atC(t.x + 10, t.y + 8); await page.mouse.click(x, y); await sleep(150); }
    await page.click('.pe-tb button[title="粗體"]'); await page.click('.pe-tb button[title="置中"]'); await page.click('.pe-tb button[title="底線"]');
    await page.click('.pe-drop[data-k=fill]'); await page.click('.pe-tb button[title="底色"] >> nth=1'); // 黃底
    await page.click('.pe-tb button[title="文字框加外框"]'); await sleep(100);
    await page.click('.pe-tb button[title="框線顏色"] >> nth=1'); await sleep(100);
    const ft = await page.evaluate(() => PE.pages[0].anns.find(a => a.type === 'text'));
    check('PDF 編輯：文字格式（粗體、置中、底線、底色、外框顏色）', ft.bold && ft.align === 'center' && ft.underline && ft.fill === '#fff3a0' && ft.border && ft.bcolor === '#1a5fd0' && ft.color === '#d4202c', JSON.stringify(ft));
    // 插入圖片（去白底）
    fc = page.waitForEvent('filechooser'); await page.click('.pe-tb [data-tool="image"]');
    await (await fc).setFiles(path.join(W, 'pdf/stamp.png'));
    await page.waitForSelector('.modal .hd:has-text("插入圖片")');
    await page.fill('.modal input[type=number]', '2'); await page.click('.modal button:has-text("放到頁面上")'); await sleep(300);
    { const [x, y] = await atC(450, 150); await page.mouse.click(x, y); await sleep(200); }
    const im = await page.evaluate(() => { const a = PE.pages[0].anns.find(a => a.type === 'img'); return a && { ...a, t: PE.imgs[a.key].type }; });
    check('PDF 編輯：插入圖片（寬 2 公分）', im && Math.abs(im.w - 2 / 2.54 * 72) < 0.5 && im.t === 'png', JSON.stringify(im));
    check('PDF 編輯：圖片去除白底（透明）', await page.evaluate(async () => { const a = PE.pages[0].anns.find(a => a.type === 'img'); const bm = await createImageBitmap(new Blob([PE.imgs[a.key].bytes])); const c = new OffscreenCanvas(bm.width, bm.height), g = c.getContext('2d'); g.drawImage(bm, 0, 0); return g.getImageData(1, 1, 1, 1).data[3] === 0 && g.getImageData(bm.width >> 1, bm.height >> 1, 1, 1).data[3] === 255 && bm.width < 240; }));
    await page.keyboard.press('Escape'); await sleep(100);
    // 印章庫：新增、蓋章
    await page.click('.pe-tb [data-tool="stamp"]'); await page.waitForSelector('.modal .hd:has-text("印章庫")');
    check('PDF 編輯：印章庫一開始是空的', (await page.textContent('.modal .bd')).includes('尚無印章'));
    fc = page.waitForEvent('filechooser'); await page.click('.modal button:has-text("從圖片新增")');
    await (await fc).setFiles(path.join(W, 'pdf/stamp.png'));
    await page.waitForSelector('.modal .hd:has-text("新增印章")');
    await page.fill('.modal input[type=text]', '測試章'); await page.fill('.modal input[type=number]', '2.5');
    await page.click('.modal button:has-text("存到印章庫並開始蓋")'); await sleep(800);
    check('PDF 編輯：印章存到系統資料夾', fs.existsSync(path.join(W, 'root', '印章庫', '測試章.png')) && JSON.parse(fs.readFileSync(path.join(W, 'root', '印章庫', '印章庫.json'), 'utf8'))['測試章.png'].w === 2.5);
    { const [x, y] = await atC(450, 300); await page.mouse.click(x, y); await sleep(150); const [x2, y2] = await atC(450, 400); await page.mouse.click(x2, y2); await sleep(150); }
    check('PDF 編輯：印章可以連續蓋', await page.evaluate(() => PE.pages[0].anns.filter(a => a.type === 'img').length) === 3);
    await page.keyboard.press('Escape'); await sleep(100);
    await page.click('.pe-tb [data-tool="stamp"]'); await page.waitForSelector('.modal .pe-stamp');
    check('PDF 編輯：印章庫列出新印章', (await page.textContent('.modal .pe-stamp')).includes('測試章'));
    await page.click('.modal .pe-stamp'); await sleep(300);
    check('PDF 編輯：從印章庫選用', await page.evaluate(() => PE.tool === 'place' && Math.abs(PE.placing.w - 2.5 / 2.54 * 72) < 0.1));
    await page.keyboard.press('Escape');
    // 匯出並檢查
    pick = path.join(W, 'pdfout');
    await page.click('#peExport'); await page.waitForSelector('.modal .pe-name');
    await page.fill('.modal .pe-name', 'v21測試'); await page.click('.modal button:has-text("選擇資料夾並匯出")');
    await page.waitForSelector('.modal .hd:has-text("匯出完成")', { timeout: 30000 }); await page.click('.modal button:has-text("關閉")');
    const out21 = path.join(W, 'pdfout', 'v21測試.pdf');
    const T2 = await page.evaluate(() => { const a = PE.pages[0].anns.find(a => a.type === 'text'); return { ...a, th: peTextH(a) }; });
    const I2 = await page.evaluate(() => PE.pages[0].anns.find(a => a.type === 'img'));
    const res2 = JSON.parse(execFileSync('python3', [path.join(__dirname, 'pdf_check.py'), out21, JSON.stringify([[0, 100, 0, 100, 100], [0, 100, 242, 100, 100], [0, 300, 0, 100, 100], [0, T2.x, T2.y, T2.w, T2.th], [0, I2.x, I2.y, I2.w, I2.h]])]).toString());
    check('PDF 編輯：刪掉的紅色圖片不見了', res2.boxes[0].red === 0, JSON.stringify(res2.boxes[0]));
    check('PDF 編輯：刪掉的子圖層圖片不見了', res2.boxes[1].green === 0, JSON.stringify(res2.boxes[1]));
    check('PDF 編輯：沒刪的藍色圖片還在', res2.boxes[2].blue > 1000, JSON.stringify(res2.boxes[2]));
    check('PDF 編輯：匯出後沒有原有註解、剩 1 張原圖', res2.annots[0] === 0 && res2.imgsizes[0].filter(z => z[0] === 40).length === 1, JSON.stringify([res2.annots, res2.imgsizes]));
    check('PDF 編輯：文字底色與字印出', res2.boxes[3].yellow > 200 && res2.boxes[3].red > 50, JSON.stringify(res2.boxes[3]));
    check('PDF 編輯：印章印在正確位置', res2.boxes[4].red > 100, JSON.stringify(res2.boxes[4]));

    // 5c2. v2.4：頁碼打勾不閃爍；刪除原有的文字、線條、色塊（點選、Shift 加選、拖曳框選）
    await page.click('#peReset'); await sleep(200);
    if (await page.isVisible('.modal')) await page.click('.modal .btn.primary');
    await page.waitForSelector('.pe-empty');
    fc = page.waitForEvent('filechooser'); await page.click('.pe-empty button:has-text("選擇 PDF 檔")');
    await (await fc).setFiles(path.join(W, 'pdf/F.pdf'));
    await page.waitForFunction(() => document.querySelectorAll('.pe-card .pe-thumb canvas').length === 1, null, { timeout: 20000 });
    await page.evaluate(() => { window.__cv = document.querySelector('.pe-card .pe-thumb canvas'); });
    await page.hover('.pe-card'); await page.click('.pe-chk'); await sleep(200);
    check('PDF 編輯：點圈圈打勾選取頁面', await page.evaluate(() => PE.sel.size === 1 && !!document.querySelector('.pe-chk.on') && document.querySelector('.pe-card').classList.contains('sel')));
    check('PDF 編輯：選取頁面時縮圖沒有重畫（不閃爍）', await page.evaluate(() => document.querySelector('.pe-card .pe-thumb canvas') === window.__cv));
    await page.click('.pe-chk'); await sleep(150);
    check('PDF 編輯：再點圈圈取消選取', await page.evaluate(() => PE.sel.size === 0 && !document.querySelector('.pe-chk.on')));
    await page.dblclick('.pe-card >> nth=0'); await page.waitForSelector('.pe-page'); await sleep(300);
    await page.evaluate(() => { PE.zoom = 0.8; peRender(); }); await sleep(800);
    const ovF = await page.$('.pe-page >> nth=0 >> .pe-ov'); const zf = await page.evaluate(() => PE.zoom);
    const atF = async (x, y) => { const b = await ovF.boundingBox(); return [b.x + x * zf, b.y + y * zf]; };
    await page.click('.pe-tb [data-tool="objdel"]'); await page.waitForFunction(() => PE.tool === 'objdel' && peObjList(PE.pages[0]).length > 5, null, { timeout: 20000 });
    const kinds = await page.evaluate(() => { const c = {}; peObjList(PE.pages[0]).forEach(o => { c[o.kind] = (c[o.kind] || 0) + 1; }); return c; });
    check('PDF 編輯：找到文字與線條、形狀', kinds.text >= 4 && kinds.path >= 3, JSON.stringify(kinds));
    { const [x, y] = await atF(120, 115); await page.mouse.move(x, y); await sleep(250); }
    check('PDF 編輯：滑鼠移到物件上會標示', !!(await page.$('.pe-os.hov')));
    { const [x, y] = await atF(120, 115); await page.mouse.click(x, y); await sleep(250); }
    check('PDF 編輯：點選文字', await page.evaluate(() => PE.objSel && PE.objSel.keys.size === 1 && [...PE.objSel.keys][0].startsWith('t')), JSON.stringify(await page.evaluate(() => PE.objSel && [...PE.objSel.keys])));
    await page.keyboard.down('Shift'); { const [x, y] = await atF(150, 242); await page.mouse.click(x, y); await sleep(250); } await page.keyboard.up('Shift');
    check('PDF 編輯：Shift 加選線條', await page.evaluate(() => PE.objSel && PE.objSel.keys.size === 2 && [...PE.objSel.keys].some(k => k.startsWith('p'))));
    { const [x, y] = await atF(150, 200); await page.mouse.click(x, y); await sleep(250); }
    check('PDF 編輯：點空白處取消選取', await page.evaluate(() => !PE.objSel));
    { const [x, y] = await atF(120, 115); await page.mouse.click(x, y); await sleep(200); }
    await page.keyboard.down('Shift'); { const [x, y] = await atF(150, 242); await page.mouse.click(x, y); await sleep(200); }
    { const [x0, y0] = await atF(90, 370), [x1, y1] = await atF(215, 452); await page.mouse.move(x0, y0); await page.mouse.down(); await page.mouse.move(x1, y1, { steps: 6 }); await sleep(100);
      check('PDF 編輯：拖曳時出現框選框', !!(await page.$('.pe-band'))); await page.mouse.up(); await sleep(250); }
    await page.keyboard.up('Shift');
    check('PDF 編輯：框選加選色塊', await page.evaluate(() => PE.objSel && PE.objSel.keys.size === 3), JSON.stringify(await page.evaluate(() => PE.objSel && [...PE.objSel.keys])));
    await page.keyboard.press('Delete'); await sleep(500);
    check('PDF 編輯：刪除選取的文字、線條、色塊', await page.evaluate(() => (PE.pages[0].del || []).length) === 3);
    // 同一行的兩段字：刪第一段，後面的字不能移位（AAA 用標準字型、CCC 用內嵌字型）
    { const [x, y] = await atF(90, 633); await page.mouse.click(x, y); await sleep(200); await page.keyboard.press('Delete'); await sleep(400); }
    { const [x, y] = await atF(90, 712); await page.mouse.click(x, y); await sleep(200); await page.keyboard.press('Delete'); await sleep(400); }
    check('PDF 編輯：共刪除 5 個物件', await page.evaluate(() => (PE.pages[0].del || []).length) === 5, JSON.stringify(await page.evaluate(() => PE.pages[0].del)));
    check('PDF 編輯：工具列顯示可還原的數量', (await page.textContent('.pe-tb')).includes('還原 5'));
    pick = path.join(W, 'pdfout');
    await page.click('#peExport'); await page.waitForSelector('.modal .pe-name');
    await page.fill('.modal .pe-name', 'v24測試'); await page.click('.modal button:has-text("選擇資料夾並匯出")');
    await page.waitForSelector('.modal .hd:has-text("匯出完成")', { timeout: 30000 }); await page.click('.modal button:has-text("關閉")');
    const res4 = JSON.parse(execFileSync('python3', [path.join(__dirname, 'pdf_check.py'), path.join(W, 'pdfout', 'v24測試.pdf'), JSON.stringify([
      [0, 80, 95, 150, 40], [0, 80, 236, 225, 12], [0, 95, 375, 115, 75], [0, 75, 520, 150, 30], [0, 80, 278, 40, 14],
      [0, 78, 624, 40, 22], [0, 120, 624, 45, 22], [0, 80, 700, 40, 28], [0, 124, 700, 45, 28]])]).toString());
    check('PDF 編輯：刪掉的紅字不見了', res4.boxes[0].red === 0, JSON.stringify(res4.boxes[0]));
    check('PDF 編輯：刪掉的藍線不見了', res4.boxes[1].blue === 0, JSON.stringify(res4.boxes[1]));
    check('PDF 編輯：刪掉的綠色塊不見了', res4.boxes[2].green === 0, JSON.stringify(res4.boxes[2]));
    check('PDF 編輯：沒刪的黑字還在', res4.boxes[3].dark > 100 && res4.text[0].includes('KEEP-TEXT') && !res4.text[0].includes('REDTEXT'), JSON.stringify([res4.boxes[3], res4.text[0]]));
    check('PDF 編輯：沒刪的斜線還在', res4.boxes[4].blue > 30, JSON.stringify(res4.boxes[4]));
    check('PDF 編輯：刪掉標準字型的字', res4.boxes[5].red === 0 && res4.boxes[5].dark === 0, JSON.stringify(res4.boxes[5]));
    check('PDF 編輯：同一行後面的字沒有移位（標準字型）、文字也從檔案移除', res4.boxes[6].dark > 40 && !res4.text[0].includes('AAA') && res4.text[0].includes('BBB'), JSON.stringify(res4.boxes[6]));
    check('PDF 編輯：刪掉內嵌字型的字，文字也從檔案移除', res4.boxes[7].red === 0 && res4.boxes[7].dark === 0 && !res4.text[0].includes('CCC'), JSON.stringify([res4.boxes[7], res4.text[0]]));
    check('PDF 編輯：同一行後面的字沒有移位（內嵌字型）', res4.boxes[8].dark > 40 && res4.text[0].includes('DDD'), JSON.stringify([res4.boxes[8], res4.text[0]]));

    // 5d. v2.2：檔案大小顯示、只匯出選取頁、超過上傳限制自動分割、單頁太大選解析度
    await page.click('#peReset'); await sleep(200);
    if (await page.isVisible('.modal')) await page.click('.modal .btn.primary');
    await page.waitForSelector('.pe-empty');
    fc = page.waitForEvent('filechooser'); await page.click('.pe-empty button:has-text("選擇 PDF 檔")');
    await (await fc).setFiles([path.join(W, 'pdf/D.pdf'), path.join(W, 'pdf/E.pdf')]);
    await page.waitForFunction(() => PE.pages.length === 4);
    await page.waitForFunction(() => /約 [\d.]+ MB/.test(document.querySelector('#peSize')?.textContent || ''), null, { timeout: 30000 });
    const est = parseFloat((await page.textContent('#peSize')).match(/約 ([\d.]+) MB/)[1]);
    const real = ['D', 'E'].reduce((n, f) => n + fs.statSync(path.join(W, `pdf/${f}.pdf`)).size, 0) / 1e6; // 測試檔大小隨 reportlab 版本不同
    check('PDF 編輯：即時顯示合計大小（和實際檔案相近）', Math.abs(est - real) < real * 0.1, JSON.stringify([est, real]));
    await page.waitForFunction(() => [...document.querySelectorAll('.pe-csz')].every(e => /MB/.test(e.textContent)), null, { timeout: 30000 });
    check('PDF 編輯：每頁顯示單獨大小', (await page.textContent('.pe-card >> nth=3 >> .pe-csz')).includes('MB'));
    await page.click('.pe-card >> nth=0'); await sleep(600);
    check('PDF 編輯：顯示選取頁面的大小', (await page.textContent('#peSize')).includes('選取 1 頁'), await page.textContent('#peSize'));
    // 只匯出選取的頁面
    await page.click('#peExport'); await page.waitForSelector('.modal .pe-scope');
    await page.fill('.modal .pe-name', 'sel測試'); await page.check('.modal input[value="sel"]');
    await page.click('.modal button:has-text("選擇資料夾並匯出")');
    await page.waitForSelector('.modal .hd:has-text("匯出完成")', { timeout: 30000 });
    check('PDF 編輯：符合限制時顯示 ✓', (await page.textContent('.modal .bd')).includes('符合 8 MB'));
    await page.click('.modal button:has-text("關閉")');
    const rs = JSON.parse(execFileSync('python3', [path.join(__dirname, 'pdf_check.py'), path.join(W, 'pdfout', 'sel測試.pdf'), '[]']).toString());
    check('PDF 編輯：只匯出選取的 1 頁', rs.pages === 1 && rs.text[0].includes('NOISE-700-1'), JSON.stringify(rs.text));
    // 全部匯出，上傳限制 1.5 MB → 自動分割；第 4 頁單獨就 2.5 MB → 選解析度
    await page.click('.pe-grid', { position: { x: 5, y: 5 } }); await sleep(200);
    await page.click('#peExport'); await page.waitForSelector('.modal .pe-lim');
    await page.fill('.modal .pe-name', 'split測試'); await page.fill('.modal .pe-lim', '1.5');
    await page.click('.modal button:has-text("選擇資料夾並匯出")');
    await page.waitForSelector('.modal .hd:has-text("這一頁太大")', { timeout: 60000 });
    check('PDF 編輯：單頁太大時提供解析度選項', (await page.$$('.modal .pe-dpi')).length >= 2, String((await page.$$('.modal .pe-dpi')).length));
    await page.waitForSelector('.modal button:has-text("使用選取的解析度"):not([disabled])', { timeout: 90000 });
    const pickD = await page.evaluate(() => +document.querySelector('.pe-dpi.on')?.dataset.d);
    check('PDF 編輯：預設選符合限制裡最高的解析度、有預覽', pickD > 0 && !!(await page.$('.modal .pe-dpiprev canvas')), String(pickD));
    await page.click('.modal button:has-text("使用選取的解析度")');
    await page.waitForSelector('.modal .hd:has-text("已自動分割")', { timeout: 90000 });
    await page.click('.modal button:has-text("關閉")');
    const sp = ['split測試(1-2頁).pdf', 'split測試(3頁).pdf', 'split測試(4頁).pdf'].map(n => path.join(W, 'pdfout', n));
    check('PDF 編輯：依頁序分割成 3 個檔', sp.every(f => fs.existsSync(f)), fs.readdirSync(path.join(W, 'pdfout')).join(','));
    if (sp.every(f => fs.existsSync(f))) {
      const sizes = sp.map(f => fs.statSync(f).size);
      check('PDF 編輯：每個分割檔都不超過 1.5 MB', sizes.every(z => z <= 1.5e6), JSON.stringify(sizes));
      const pc = sp.map(f => JSON.parse(execFileSync('python3', [path.join(__dirname, 'pdf_check.py'), f, '[]']).toString()));
      check('PDF 編輯：分割檔頁數與內容正確', pc[0].pages === 2 && pc[1].pages === 1 && pc[2].pages === 1 && pc[0].text[1].includes('NOISE-700-2') && pc[1].text[0].includes('NOISE-700-3'), JSON.stringify(pc.map(x => x.text)));
    }
    await page.evaluate(() => peRender()); await sleep(1500);
    // v2.3：超過限制時壓縮成單一檔案
    await page.click('.pe-grid', { position: { x: 5, y: 5 } }); await sleep(200);
    await page.click('#peExport'); await page.waitForSelector('.modal .pe-lim');
    await page.fill('.modal .pe-name', 'comp測試'); await page.check('.modal input[name="peOver"][value="compress"]');
    await page.click('.modal button:has-text("選擇資料夾並匯出")');
    await page.waitForSelector('.modal .hd:has-text("壓縮成單一檔案")', { timeout: 60000 });
    check('PDF 編輯：整份壓縮提供解析度選項', (await page.$$('.modal .pe-dpi')).length >= 2);
    await page.waitForSelector('.modal button:has-text("使用選取的解析度"):not([disabled])', { timeout: 120000 });
    await page.click('.modal button:has-text("使用選取的解析度")');
    await page.waitForSelector('.modal .hd:has-text("匯出完成")', { timeout: 60000 });
    check('PDF 編輯：壓縮成單一檔案的提示', (await page.textContent('.modal .bd')).includes('已壓縮成單一檔案'), await page.textContent('.modal .bd'));
    await page.click('.modal button:has-text("關閉")');
    { const f = path.join(W, 'pdfout', 'comp測試.pdf'); const ok = fs.existsSync(f);
      const r = ok && JSON.parse(execFileSync('python3', [path.join(__dirname, 'pdf_check.py'), f, '[]']).toString());
      check('PDF 編輯：壓縮後單一檔案、4 頁、不超過 1.5 MB', ok && r.pages === 4 && fs.statSync(f).size <= 1.5e6, ok ? String(fs.statSync(f).size) : 'missing'); }
    check('PDF 編輯：記住超過限制時的處理方式', await page.evaluate(() => PE.overMode === 'compress'));
    check('PDF 編輯：超過限制的頁面醒目標示', !!(await page.$('.pe-card >> nth=3 >> .pe-csz.over')) && !!(await page.$('#peSize .pe-szp.over')));
    pick = path.join(W, 'root');
    await page.click('nav button:has-text("文件產出")'); await sleep(300);
  }

  // 5e. v2.5：自訂模板、其他文件、專技人員分設計／監造／裝置、文件產出新介面、PDF 編輯平移與刪除
  {
    // 自訂模板：匯入一般 Word，選取文字換成欄位
    await page.click('nav button:has-text("模板與版本")'); await sleep(300);
    let fc = page.waitForEvent('filechooser'); await page.click('#btnCustomTpl'); await (await fc).setFiles(path.join(W, 'pdf', 'custom.docx'));
    await page.waitForSelector('.ctpl-pv section', { timeout: 15000 });
    await page.evaluate(() => { const el = [...document.querySelectorAll('.ctpl-pv p')].find(p => p.textContent.includes('監造人證號')); const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
    await page.dispatchEvent('.ctpl-pv', 'mouseup');
    check('自訂模板：滑鼠選取的文字自動填入', (await page.inputValue('#ctplText')) === '監造人證號：消師證字第二號', await page.inputValue('#ctplText'));
    const rep = async (txt, fld) => { await page.fill('#ctplText', txt); await page.selectOption('#ctplField', fld); await page.click('#ctplApply'); await page.waitForFunction(t => !document.querySelector('#ctplText').value, txt); await sleep(500); };
    await rep('消師證字第二號', '監造人證書字號');   // 跨越兩段不同格式的文字
    await rep('消師證字第一號', '證書字號');
    await rep('臺中市測試路1號', '建築地址');
    await page.fill('#ctplText', '不存在的文字'); await page.selectOption('#ctplField', '工程名稱'); await page.click('#ctplApply'); await sleep(300);
    check('自訂模板：找不到文字會提醒', (await page.textContent('.toast >> nth=-1')).includes('找不到'));
    { const mk = await page.$$eval('.ctpl-pv mark.ctpl-mk', a => a.map(x => x.textContent)); check('自訂模板：預覽標出已設定的欄位', mk.length === 4, JSON.stringify(mk)); }
    await page.fill('#ctplName', '監造測試切結書');
    await page.click('#ctplSave'); await page.waitForSelector('.modal .hd:has-text("自訂模板已儲存")', { timeout: 10000 });
    await page.click('.modal .btn'); await sleep(300);
    const tf = path.join(W, 'root', 'templates', '監造測試切結書_template.docx');
    const tinfo = await page.evaluate(() => { const i = S.tplInfo['監造測試切結書_template.docx']; const d = S.settings.docs.find(d => d.name === '監造測試切結書'); return i && d && { f: Object.keys(i.fields).sort(), pool: d.pool, no: d.no }; });
    check('自訂模板：存進 templates 並成為其他文件', fs.existsSync(tf) && tinfo && tinfo.pool && tinfo.no === -1 && tinfo.f.join() === '建築地址,監造人證書字號,證書字號', JSON.stringify(tinfo));

    // 其他文件：在文件產出加入
    await page.click('nav button:has-text("文件產出")'); await sleep(500);
    check('文件產出：大按鈕與步驟列', (await page.$$('#main .bigbtn')).length >= 6 && (await page.$$('#stepper .stp')).length >= 3);
    await page.click('#btnExtraDocs'); await page.waitForSelector('.modal .xdoc');
    await page.click('.modal .xdoc:has-text("監造測試切結書")'); await page.click('.modal .btn.primary'); await sleep(800);
    const xd = await page.evaluate(() => caseDocs().filter(x => x.extra).map(x => [x.doc.name, x.include]));
    check('其他文件：加入後會產出', JSON.stringify(xd) === '[["監造測試切結書",true]]', JSON.stringify(xd));
    check('其他文件：最後一步列出並可移除', (await page.$$('#main .card.final tr:has-text("監造測試切結書") button')).length === 1);

    // 專技人員：監造人預設同設計人
    await page.evaluate(() => { S.cs.values['證書字號'] = '設計證號A'; S.cs.proSame = {}; saveDraft(); render(); }); await sleep(500);
    const same = await page.evaluate(() => ({ v: S.cs.values['監造人證書字號'], box: [...document.querySelectorAll('.grp .t label.chk')].some(x => x.textContent.includes('同設計人') && x.querySelector('input').checked) }));
    check('專技人員：監造人預設同設計人並帶入資料', same.v === '設計證號A' && same.box, JSON.stringify(same));
    const fill = async () => page.evaluate(async () => { const cd = caseDocs().find(x => x.doc.name === '監造測試切結書'); const b = await fillTemplate((await tplBuffer(cd.file)).slice(0), resolver(cd)); const z = await JSZip.loadAsync(b); return (await z.file('word/document.xml').async('string')).replace(/<[^>]+>/g, ''); });
    let txt = await fill();
    check('專技人員：同設計人時兩個證號相同', txt.includes('監造人證號：設計證號A') && txt.includes('設計人證號：設計證號A'), txt.slice(0, 120));
    await page.evaluate(() => { const l = [...document.querySelectorAll('.grp .t label.chk')].find(x => x.textContent.includes('同設計人')); l.querySelector('input').click(); }); await sleep(500);
    await page.fill('label.f[data-field="監造人證書字號"] input', '監造證號B'); await sleep(300);
    await page.evaluate(() => { S.cs.values['證書字號'] = '設計證號C'; saveDraft(); });
    txt = await fill();
    check('專技人員：取消同設計人後可分開填寫', txt.includes('監造人證號：監造證號B') && txt.includes('設計人證號：設計證號C'), txt.slice(0, 120));
    check('專技人員：欄位已登記在設定裡', await page.evaluate(() => ['監造人', '裝置人'].every(r => S.settings.groups.includes(r) && S.settings.fields.some(f => f.name === r + '證書字號'))));
    await page.evaluate(() => { S.cs.extraDocs = []; S.cs.proSame = {}; saveDraft(); render(); });

    // v2.6 竣工查驗
    const mig = await page.evaluate(() => { const st = { options: { schema: 4 }, groups: [], fields: [{ name: '管理權人通訊處', group: '業主' }], checkGroups: [{ name: '檢附資料', pairs: true, items: ['其他'] }], docs: [], categories: [] };
      migrateSettings(st); return { sc: st.options.schema, f: st.fields.map(f => f.name).join(), j: st.docs.map(d => d.id).join(), c: st.categories.map(c => c.name).join(), p: st.checkGroups[0].items.join(), g: st.checkGroups.some(g => g.items.includes('監造人異動')) }; });
    check('竣工：舊設定升級加入竣工查驗', mig.sc === 5 && mig.f === '管理權人通訊處,管理權人統編' && mig.j.includes('j08b') && mig.c === '竣工-變使室修,竣工-室內裝修,竣工-新建' && mig.p.includes('外觀照片') && mig.g, JSON.stringify(mig));
    check('竣工：讀得到子資料夾裡的模板', await page.evaluate(() => !!S.tplInfo['竣工查驗/竣工查驗申請書_template.docx'] && S.tplInfo['竣工查驗/竣工查驗案件檢附資料檢查表_template.docx'].clCols === 2));
    await page.evaluate(() => { S.cs = blankCase(); S.cs.abbr = '竣工測試'; selectCategory('cj1'); Object.assign(S.cs.values, { 專技人員姓名: '設計甲', 證書字號: '設計證1', 管理權人統編: '12345678' }); saveDraft(); render(); }); await sleep(600);
    check('竣工：檢查表顯示檢附／不需兩欄', (await page.$$eval('.cltable th', a => a.map(x => x.textContent).join())).includes('檢附,不需'));
    const names = () => page.evaluate(() => caseDocs().filter(x => x.include).map(x => fileName(x.doc.no, S.cs.abbr, x.doc.name, '.docx')));
    let nm = await names();
    check('竣工：同一人只出一份委託書，沒勾異動不出報備書', nm.filter(n => n.includes('委託書')).length === 1 && !nm.some(n => n.includes('報備書')) && nm.includes('11竣工測試-危險物品切結書.docx'), nm.join(' '));
    const docText = name => page.evaluate(async n => { const cd = caseDocs().find(x => x.doc.name === n); const b = await fillTemplate((await tplBuffer(cd.file)).slice(0), resolver(cd), { cond: condEval }); const z = await JSZip.loadAsync(b); return (await z.file('word/document.xml').async('string')).replace(/<[^>]+>/g, ''); }, name);
    let wt = await docText('委託書');
    check('竣工：同一份委託書監造、裝置都勾', wt.includes('受託人：設計甲 ■監造■裝置■竣工查驗'), wt.slice(-60));
    await page.evaluate(() => { S.cs.proSame = { 裝置人: false }; Object.assign(S.cs.values, { 裝置人姓名: '裝置乙', 裝置人證書字號: '裝置證2', 裝置人電話: '04-0000' }); saveDraft(); render(); }); await sleep(500);
    nm = await names();
    check('竣工：裝置人不同時委託書分兩份', nm.includes('08竣工測試-委託書(監造人).docx') && nm.includes('08竣工測試-委託書(裝置人).docx'), nm.join(' '));
    wt = await docText('委託書(裝置人)');
    check('竣工：裝置人那份帶入裝置人資料', wt.includes('受託人電話：04-0000') && wt.includes('受託人：裝置乙 □監造■裝置■竣工查驗'), wt.slice(-80));
    wt = await docText('委託書(監造人)');
    check('竣工：監造人那份帶入監造人資料', wt.includes('受託人：設計甲 ■監造□裝置■竣工查驗'), wt.slice(-60));
    check('竣工：步驟裡有監造人異動勾選', (await page.$$('#main .chk:has-text("監造人異動")')).length === 1);
    await page.evaluate(() => { S.cs.checks['監造人異動'] = true; saveDraft(); render(); }); await sleep(400);
    nm = await names();
    check('竣工：勾監造人異動才出報備書', nm.includes('08竣工測試-變更監造人報備書.docx'), nm.join(' '));
    await page.click('.cltable tr:has(td.c:text-is("12")) td.clc[data-s="有"]'); await sleep(500);
    const fac = await page.evaluate(() => ({ cl: [S.cs.cl[6], S.cs.cl[11], S.cs.cl[12]].join(), tpl: S.cs.docChoices.j11.tpl, nm: caseDocs().filter(x => x.include).map(x => fileName(x.doc.no, S.cs.abbr, x.doc.name, '')).filter(n => n.includes('危險')) }));
    check('竣工：檢查表勾第 12 項自動換工廠版並校正 6、11 項', fac.cl === '有,不須,有' && fac.tpl === 1 && fac.nm.join() === '12竣工測試-危險物品切結書', JSON.stringify(fac));
    await page.evaluate(() => { pickTemplate(docById('j11'), 0); saveDraft(); render(); }); await sleep(300);
    check('竣工：改回一般版時第 11 項需要、6 與 12 項不需', await page.evaluate(() => [S.cs.cl[6], S.cs.cl[11], S.cs.cl[12]].join()) === '不須,有,不須');
    const ct = await docText('竣工查驗案件檢附資料檢查表');
    check('竣工：兩欄式檢查表打勾正確', ct.includes('11危險物品切結書■□') && ct.includes('12一般工廠切結書□■'), ct.slice(0, 200));
    wt = await docText('竣工所需文件');
    check('竣工：所需文件依條件列出', wt.includes('報備書') && !wt.includes('工廠版切結書'), wt);
    check('竣工：檢查資料沒有錯誤', await page.evaluate(() => !validateCase().some(m => m.type === 'err')), JSON.stringify(await page.evaluate(() => validateCase())));
    await page.evaluate(() => { S.cs = blankCase(); selectCategory(S.settings.categories[0].id); saveDraft(); render(); }); await sleep(300);

    // PDF 編輯：放大後可以捲到最左邊；只有一個刪除按鈕、只刪選取頁
    await page.click('nav button:has-text("PDF 編輯")'); await sleep(300);
    if (await page.isVisible('#peReset')) { await page.click('#peReset'); await sleep(200); if (await page.isVisible('.modal')) await page.click('.modal .btn.primary'); }
    await page.waitForSelector('.pe-empty');
    fc = page.waitForEvent('filechooser'); await page.click('.pe-empty button:has-text("選擇 PDF 檔")');
    await (await fc).setFiles(path.join(W, 'pdf/A.pdf'));
    await page.waitForFunction(() => PE.pages.length === 2);
    check('PDF 編輯：不再顯示來源檔標籤列', (await page.$$('#peSrcs, .pe-src')).length === 0);
    check('PDF 編輯：縮圖上沒有單頁刪除鈕', (await page.$$('.pe-card .pe-tools .del')).length === 0);
    await page.click('.pe-card >> nth=1 >> .pe-chk');
    await page.click('.pe-gbar button:has-text("刪除選取的 1 頁")'); await sleep(300);
    check('PDF 編輯：只刪除打勾的那一頁', await page.evaluate(() => PE.pages.length === 1 && PE.pages[0].idx === 0));
    await page.evaluate(() => { PE.mode = 'edit'; peRender(); }); await sleep(500);
    for (let i = 0; i < 6; i++) { await page.evaluate(() => peZoom(1.4)); await sleep(100); }
    const pan = await page.evaluate(() => { const sc = $('#peScroll'); sc.scrollLeft = 0; const pg = sc.querySelector('.pe-page'); return { pl: pg.getBoundingClientRect().left, sl: sc.getBoundingClientRect().left, sw: sc.scrollWidth, cw: sc.clientWidth }; });
    check('PDF 編輯：放大後可以平移到頁面最左邊', pan.sw > pan.cw && pan.pl >= pan.sl, JSON.stringify(pan));
    await page.evaluate(() => peZoom('fit')); await sleep(200);
    const fitc = await page.evaluate(() => { const sc = $('#peScroll'), r = sc.getBoundingClientRect(), p = sc.querySelector('.pe-page').getBoundingClientRect(); return Math.abs((p.left - r.left) - (r.right - p.right)) < 30; });
    check('PDF 編輯：沒放大時頁面仍置中', fitc);
    await page.click('nav button:has-text("文件產出")'); await sleep(300);
  }

  // 5g. v2.7：多選、複製貼上、貼到多頁、批次頁碼及圖名
  {
    const { execFileSync } = require('child_process');
    const shot = async n => { if (process.env.E2E_SHOTS) await page.screenshot({ path: path.join(process.env.E2E_SHOTS, n + '.png') }); };
    const check27 = (n, ok, extra) => check('PDF 編輯 v2.7：' + n, ok, extra);
    await page.click('nav button:has-text("PDF 編輯")'); await sleep(300);
    if (await page.isVisible('#peReset')) { await page.click('#peReset'); await sleep(200); if (await page.isVisible('.modal')) await page.click('.modal .btn.primary'); }
    await page.waitForSelector('.pe-empty');
    let fc = page.waitForEvent('filechooser'); await page.click('.pe-empty button:has-text("選擇 PDF 檔")');
    await (await fc).setFiles([path.join(W, 'pdf/A.pdf'), path.join(W, 'pdf/B.pdf')]);
    await page.waitForFunction(() => PE.pages.length === 3, null, { timeout: 20000 });
    await page.dblclick('.pe-card >> nth=0'); await page.waitForSelector('.pe-page'); await sleep(300);
    await page.evaluate(() => { PE.zoom = 0.8; PE.scrollTo = PE.pages[0].id; peRender(); }); await sleep(800);
    const z = 0.8;
    const at = async (i, x, y) => { await page.evaluate(([i, y]) => { const sc = document.querySelector('#peScroll'), el = document.querySelectorAll('.pe-page')[i]; const top = el.offsetTop + y * PE.zoom; if (top < sc.scrollTop + 60 || top > sc.scrollTop + sc.clientHeight - 120) sc.scrollTop = Math.max(0, top - 250); }, [i, y]); await sleep(120);
      const b = await (await page.$(`.pe-page >> nth=${i} >> .pe-ov`)).boundingBox(); return [b.x + x * z, b.y + y * z]; };
    const drag = async (i, x1, y1, x2, y2) => { const a = await at(i, x1, y1); await page.mouse.move(...a); await page.mouse.down(); const b = [a[0] + (x2 - x1) * z, a[1] + (y2 - y1) * z]; await page.mouse.move(...b, { steps: 6 }); await page.mouse.up(); await sleep(150); };
    const clickAt = async (i, x, y) => { const p = await at(i, x, y); await page.mouse.click(...p); await sleep(150); };
    await page.click('.pe-tb [data-tool="rect"]'); await drag(0, 100, 200, 200, 260);
    await page.click('.pe-tb [data-tool="line"]'); await drag(0, 100, 290, 220, 320);
    await page.click('.pe-tb [data-tool="text"]'); await clickAt(0, 300, 230); await page.waitForSelector('.pe-ta'); await page.keyboard.type('本次申請範圍'); await page.keyboard.press('Escape'); await sleep(150);
    await page.click('.pe-tb [data-tool="select"]');
    const sel = () => page.evaluate(() => PE.annSel ? PE.annSel.ids.length : 0);
    const anns = i => page.evaluate(i => PE.pages[i].anns.map(a => ({ type: a.type, ...peBBox(a) })), i);
    check27('一開始沒有可貼上的內容', await page.isDisabled('#pePaste'));
    await clickAt(0, 40, 40); check27('點空白處取消選取', await sel() === 0 && await page.isDisabled('#peCopy'));
    await drag(0, 60, 160, 520, 360);
    check27('拖曳框選到 3 個標註', await sel() === 3 && (await page.$$('.pe-page >> nth=0 >> .pe-multi')).length === 3);
    await shot('multi');
    await page.keyboard.down('Shift'); await clickAt(0, 150, 230); await page.keyboard.up('Shift');
    check27('Shift 點選取消其中一個', await sel() === 2);
    await page.keyboard.down('Shift'); await clickAt(0, 150, 230); await page.keyboard.up('Shift');
    check27('Shift 再點一次加選回來', await sel() === 3);
    const o0 = await anns(0); await drag(0, 150, 230, 180, 250); const o1 = await anns(0);
    check27('拖一個，選取的全部一起移動', o1.every((a, k) => Math.abs(a.x - o0[k].x - 30) < 1 && Math.abs(a.y - o0[k].y - 20) < 1) && await sel() === 3, JSON.stringify(o1));
    await page.keyboard.press('Control+z'); await sleep(200);
    check27('復原一次移動', JSON.stringify(await anns(0)) === JSON.stringify(o0));
    await drag(0, 60, 160, 520, 360); await page.keyboard.press('Control+c'); await sleep(150);
    check27('Ctrl+C 後貼上按鈕可用', !(await page.isDisabled('#pePaste')));
    { const p = await at(0, 400, 500); await page.mouse.move(...p); } await page.keyboard.press('Control+v'); await sleep(300);
    let a = await anns(0);
    check27('貼在同一頁：往右下錯開 12', a.length === 6 && a.slice(3).every((b, k) => Math.abs(b.x - o0[k].x - 12) < .1 && Math.abs(b.y - o0[k].y - 12) < .1) && await sel() === 3, JSON.stringify(a.slice(3)));
    await page.keyboard.press('Control+v'); await sleep(300); a = await anns(0);
    check27('連續貼上再錯開', a.length === 9 && Math.abs(a[6].x - o0[0].x - 24) < .1);
    await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z'); await sleep(300);
    { const p = await at(1, 400, 500); await page.mouse.move(...p); } await page.keyboard.press('Control+v'); await sleep(300);
    check27('貼到滑鼠指著的另一頁：位置相同', JSON.stringify(await anns(1)) === JSON.stringify(o0), JSON.stringify(await anns(1)));
    // 貼到多頁
    await page.click('#pePasteMany'); await page.waitForSelector('.modal .hd:has-text("貼到多頁")');
    await page.fill('.modal .pe-range', '2-9'); await page.click('.modal .btn.primary'); await sleep(200);
    check27('貼到多頁：超出範圍會提醒', (await page.textContent('.modal .pe-err')).includes('超出範圍'));
    await page.check('.modal input[name=pePm] >> nth=0'); await page.click('.modal .btn.primary'); await sleep(300);
    const cnt = await page.evaluate(() => PE.pages.map(p => p.anns.length));
    check27('貼到全部頁面，已經有的頁面略過', cnt.join() === '3,3,3', cnt.join());
    const inPage = await page.evaluate(() => { const { W, H } = peDims(PE.pages[2]); return PE.pages[2].anns.every(a => { const b = peBBox(a); return b.x >= 0 && b.y >= 0 && b.x + b.w <= W + .1 && b.y + b.h <= H + .1; }); });
    check27('不同大小的頁面貼上後仍在頁面內', inPage);
    await page.keyboard.press('Control+z'); await sleep(300);
    check27('貼到多頁可一次復原', (await page.evaluate(() => PE.pages.map(p => p.anns.length))).join() === '3,3,0');
    // 多選刪除
    await drag(1, 60, 160, 520, 360); await page.keyboard.press('Delete'); await sleep(200);
    check27('Delete 一次刪除選取的多個', (await anns(1)).length === 0 && (await anns(0)).length === 3);
    // 打字時 Ctrl+C/V 是一般文字複製，不會貼出標註
    await page.click('.pe-tb [data-tool="text"]'); await clickAt(1, 100, 600); await page.waitForSelector('.pe-ta'); await page.keyboard.type('ABC'); await page.keyboard.press('Control+a'); await page.keyboard.press('Control+c'); await page.keyboard.press('End'); await page.keyboard.press('Control+v'); await page.keyboard.press('Escape'); await sleep(200);
    check27('打字中的 Ctrl+C／V 仍是文字複製貼上', await page.evaluate(() => PE.pages[1].anns.length === 1 && PE.pages[1].anns[0].text === 'ABCABC'), await page.evaluate(() => JSON.stringify(PE.pages[1].anns)));
    await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z'); await sleep(200);

    // 點兩下文字框改字
    await page.click('.pe-tb [data-tool="select"]');
    { const q = await page.evaluate(() => PE.pages[0].anns.find(a => a.type === 'text')); const p = await at(0, q.x + 15, q.y + 10); await page.mouse.dblclick(...p); await sleep(300); }
    check27('點兩下文字框可以改字', !!(await page.$('.pe-ta')) && await page.textContent('.pe-ta') === '本次申請範圍');
    await page.keyboard.press('Escape'); await sleep(150);

    // ---------- 批次頁碼 ----------
    await page.evaluate(() => { PE.pages.forEach(p => p.anns = []); localStorage.removeItem('peNum'); peRender(); });
    await page.click('#peNumBtn'); await page.waitForSelector('.pe-nmodal .pe-nrow');
    check27('頁碼視窗列出每一頁，預設 F-01 起', (await page.$$eval('.pe-nrow .code', e => e.map(x => x.textContent))).join() === 'F-01,F-02,F-03');
    await page.fill('.pe-nstart', '3');
    // 模擬從 Excel 貼上一整欄
    await page.evaluate(() => { const dt = new DataTransfer(); dt.setData('text/plain', '火警系統昇位圖\r\nF-99 一層火警平面圖\r\n"二層火警\n平面圖"\r\n多的一列\r\n'); const i = document.querySelector('.pe-nrow input.nm'); i.focus(); i.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); });
    const nm = await page.$$eval('.pe-nrow input.nm', e => e.map(x => x.value));
    check27('貼上 Excel 整欄圖名', nm.join('|') === '火警系統昇位圖|一層火警平面圖|二層火警 平面圖', nm.join('|'));
    check27('號碼跟著起始值', (await page.$$eval('.pe-nrow .code', e => e.map(x => x.textContent))).join() === 'F-03,F-04,F-05');
    await sleep(700); await shot('numdlg');
    // 在預覽上拖到右下角
    { const b = await (await page.$('.pe-nov')).boundingBox(); const bx = await page.evaluate(() => { const r = document.querySelector('.pe-nov .pe-nframe'); const q = r.getBoundingClientRect(); return [q.x + q.width / 2, q.y + q.height / 2]; });
      await page.mouse.move(...bx); await page.mouse.down(); await page.mouse.move(b.x + b.width - 40, b.y + b.height - 15, { steps: 6 }); await page.mouse.up(); await sleep(200); }
    check27('預覽拖曳後以右下角為基準', (await page.textContent('.pe-nwhere')).includes('距右邊') && (await page.textContent('.pe-nwhere')).includes('距下緣'), await page.textContent('.pe-nwhere'));
    await page.click('.pe-nmodal .ft .btn.primary'); await sleep(500);
    const texts = () => page.evaluate(() => PE.pages.map(p => p.num ? peNumText(p) : ''));
    check27('套用後每頁有頁碼與圖名', (await texts()).join('|') === 'F-03 火警系統昇位圖|F-04 一層火警平面圖|F-05 二層火警 平面圖', (await texts()).join('|'));
    const gaps = () => page.evaluate(() => PE.pages.filter(p => p.num).map(p => { const { W, H } = peDims(p), a = peNumAnn(p); return [Math.round(W - a.x - a.w), Math.round(H - a.y - peTextH(a))]; }));
    const g = await gaps();
    check27('不同大小頁面：離右下角距離相同', g.every(x => x[0] === g[0][0] && x[1] === g[0][1]) && g[0][0] < 80, JSON.stringify(g));
    check27('編輯畫面顯示頁碼', (await page.textContent('.pe-page >> nth=0 >> .pe-ov')).includes('F-03 火警系統昇位圖'));
    await page.click('.pe-tb [data-tool="eraser"]'); { const q = await (await page.$('.pe-page >> nth=0 >> .pe-num text')).boundingBox(); await page.mouse.click(q.x + 5, q.y + q.height / 2); }
    check27('橡皮擦不會單獨刪掉頁碼', (await texts())[0].startsWith('F-03'));
    await page.click('.pe-tb [data-tool="select"]');
    { const el = await page.$('.pe-page >> nth=0 >> .pe-num .hit'); await el.scrollIntoViewIfNeeded(); await sleep(200); const q = await el.boundingBox(); await page.mouse.dblclick(q.x + q.width / 2, q.y + q.height / 2); }
    await page.waitForSelector('.pe-nmodal');
    check27('點兩下頁碼開啟修改視窗', await page.inputValue('.pe-nstart') === '3' && (await page.$$('.pe-ntabs button')).length === 2);
    await page.click('.pe-nmodal .ft button:has-text("取消")');
    // 匯出檢查
    const boxesNow = () => page.evaluate(() => PE.pages.map((p, i) => { const a = peNumAnn(p); return [i, a.x, a.y, a.w, peTextH(a)]; }));
    const bx1 = await boxesNow();
    pick = path.join(W, 'pdfout');
    await page.click('#peExport'); await page.waitForSelector('.modal .pe-name'); await page.fill('.modal .pe-name', '頁碼測試');
    await page.click('.modal button:has-text("選擇資料夾並匯出")'); await page.waitForSelector('.modal .hd:has-text("匯出完成")', { timeout: 30000 });
    await page.click('.modal button:has-text("關閉")');
    const out27 = path.join(W, 'pdfout', '頁碼測試.pdf');
    const r = JSON.parse(execFileSync('python3', [path.join(__dirname, 'pdf_check.py'), out27, JSON.stringify(bx1)]).toString());
    check27('匯出的每一頁（含旋轉頁）右下角印有紅色頁碼', r.boxes.every(b => b.red > 80), JSON.stringify(r.boxes));
    // 整理頁面：拖曳換順序 → 自動重排，圖名跟著頁面
    await page.click('.pe-seg button:has-text("整理")'); await sleep(600);
    check27('縮圖下顯示號碼', (await page.$$eval('.pe-cap .num', e => e.map(x => x.textContent))).join() === 'F-03,F-04,F-05');
    { const c = await page.$$('.pe-card .pe-thumb'); const s = await c[2].boundingBox(), t = await c[0].boundingBox();
      await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2); await page.mouse.down(); await page.mouse.move(t.x + 5, t.y + t.height / 2, { steps: 10 }); await page.mouse.up(); await sleep(500); }
    check27('調換順序後號碼自動重排、圖名跟著頁面', (await texts()).join('|') === 'F-03 二層火警 平面圖|F-04 火警系統昇位圖|F-05 一層火警平面圖', (await texts()).join('|'));
    await page.click('.pe-card >> nth=1'); await page.keyboard.press('Delete'); await sleep(400);
    check27('刪頁後號碼遞補', (await texts()).join('|') === 'F-03 二層火警 平面圖|F-04 一層火警平面圖', (await texts()).join('|'));
    await page.keyboard.press('Control+z'); await sleep(400);
    // 第二批：把第 3 頁改成「水-」
    await page.click('#peNumBtn'); await page.waitForSelector('.pe-nmodal .pe-nrow');
    await page.click('.pe-ntabs button.add'); await page.fill('.pe-nmodal .pe-range', '3'); await sleep(150);
    check27('範圍和另一批重疊會提醒', (await page.textContent('.pe-nwarn')).includes('另一批'));
    await page.fill('.pe-nprefix', '水-'); await page.fill('.pe-nstart', '1'); await page.check('.pe-nmodal input[data-k=total]'); await page.check('.pe-nmodal input[data-k=bg]');
    await page.click('.pe-nmodal .ft .btn.primary'); await sleep(400);
    check27('分批編號', (await texts()).join('|') === 'F-03 二層火警 平面圖|F-04 火警系統昇位圖|水-01/01 一層火警平面圖', (await texts()).join('|'));
    // 只匯出選取頁：號碼沿用畫面
    await page.click('.pe-card >> nth=1');
    await page.click('#peExport'); await page.waitForSelector('.modal .pe-name'); await page.fill('.modal .pe-name', '單頁'); await page.check('.modal input[value=sel]');
    const b2 = await page.evaluate(() => { const a = peNumAnn(PE.pages[1]); return [0, a.x, a.y, a.w, peTextH(a)]; });
    check27('只匯出一頁時仍是原號碼', await page.evaluate(() => peNumText(PE.pages[1])) === 'F-04 火警系統昇位圖');
    await page.click('.modal button:has-text("選擇資料夾並匯出")'); await page.waitForSelector('.modal .hd:has-text("匯出完成")', { timeout: 30000 }); await page.click('.modal button:has-text("關閉")');
    const r2 = JSON.parse(execFileSync('python3', [path.join(__dirname, 'pdf_check.py'), path.join(W, 'pdfout', '單頁.pdf'), JSON.stringify([b2])]).toString());
    check27('單頁匯出印有頁碼', r2.pages === 1 && r2.boxes[0].red > 80, JSON.stringify(r2.boxes));
    // 編輯紀錄保留
    const before = (await texts()).join('|');
    const recName = await page.evaluate(() => PE.rec ? PE.rec.name : '單頁.pdfedit');
    await page.click('#peReset'); await sleep(200); if (await page.isVisible('.modal')) await page.click('.modal .btn.primary');
    await page.waitForSelector('.pe-empty');
    check27('重新開始會清掉剪貼簿', await page.evaluate(() => PE.clip === null));
    fs.copyFileSync(path.join(W, 'pdfout', recName), path.join(W, 'pdf', 'num.pdfedit'));
    await page.evaluate(() => { window.showOpenFilePicker = undefined; }); // 走一般選檔
    fc = page.waitForEvent('filechooser'); await page.click('.pe-empty button:has-text("開啟編輯紀錄")'); await (await fc).setFiles(path.join(W, 'pdf', 'num.pdfedit'));
    await page.waitForFunction(() => PE.pages.length === 3, null, { timeout: 20000 }); await sleep(500);
    check27('開啟編輯紀錄保留頁碼', (await texts()).join('|') === before, (await texts()).join('|'));
    // 刪除一批、全部刪除
    await page.click('#peNumBtn'); await page.waitForSelector('.pe-nmodal .pe-nrow');
    await page.click('.pe-ntabs button:has-text("水-")'); await page.click('.pe-nmodal .ft button:has-text("刪除這批頁碼")');
    await page.click('.modal:not(.pe-nmodal) .btn.primary'); await sleep(400);
    check27('刪除單一批次', (await texts()).join('|') === 'F-03 二層火警 平面圖|F-04 火警系統昇位圖|', (await texts()).join('|'));
    await page.keyboard.press('Control+z'); await sleep(300);
    await page.click('#peNumBtn'); await page.waitForSelector('.pe-nmodal .pe-nrow'); await page.click('.pe-nmodal .ft button:has-text("全部刪除")');
    await page.click('.modal:not(.pe-nmodal) .btn.primary'); await sleep(400);
    check27('全部刪除頁碼', (await texts()).join('') === '');
    await page.keyboard.press('Control+z'); await sleep(300);
    check27('刪除頁碼可復原', (await texts()).join('|') === before);
    await shot('grid');
    await page.dblclick('.pe-card >> nth=0'); await page.waitForSelector('.pe-page'); await sleep(900); await shot('edit');
    await page.setViewportSize({ width: 1000, height: 700 }); await sleep(500); await shot('edit-small');
    await page.click('#peNumBtn'); await page.waitForSelector('.pe-nmodal .pe-nrow'); await sleep(900); await shot('numdlg-small');
    await page.click('.pe-nmodal .ft button:has-text("取消")');
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.click('#peReset'); await sleep(200); if (await page.isVisible('.modal')) await page.click('.modal .btn.primary');
  }

  // 5h. v2.8：參考線吸附、編輯文字時直接切換工具
  {
    const check28 = (n, ok, extra) => check('PDF 編輯 v2.8：' + n, ok, extra);
    await page.click('nav button:has-text("PDF 編輯")'); await sleep(300);
    if (await page.isVisible('#peReset')) { await page.click('#peReset'); await sleep(200); if (await page.isVisible('.modal')) await page.click('.modal .btn.primary'); }
    await page.waitForSelector('.pe-empty');
    const fc = page.waitForEvent('filechooser'); await page.click('.pe-empty button:has-text("選擇 PDF 檔")');
    await (await fc).setFiles([path.join(W, 'pdf/A.pdf')]);
    await page.waitForFunction(() => PE.pages.length >= 1, null, { timeout: 20000 });
    await page.dblclick('.pe-card >> nth=0'); await page.waitForSelector('.pe-page'); await sleep(300);
    await page.evaluate(() => { PE.zoom = 0.8; PE.scrollTo = PE.pages[0].id; peRender(); }); await sleep(800);
    const z = 0.8;
    const at = async (i, x, y) => { await page.evaluate(([i, y]) => { const sc = document.querySelector('#peScroll'), el = document.querySelectorAll('.pe-page')[i]; const top = el.offsetTop + y * PE.zoom; if (top < sc.scrollTop + 60 || top > sc.scrollTop + sc.clientHeight - 120) sc.scrollTop = Math.max(0, top - 250); }, [i, y]); await sleep(120);
      const b = await (await page.$(`.pe-page >> nth=${i} >> .pe-ov`)).boundingBox(); return [b.x + x * z, b.y + y * z]; };
    const drag = async (i, x1, y1, x2, y2) => { const a = await at(i, x1, y1); await page.mouse.move(...a); await page.mouse.down(); const b = [a[0] + (x2 - x1) * z, a[1] + (y2 - y1) * z]; await page.mouse.move(...b, { steps: 6 }); await page.mouse.up(); await sleep(150); };
    const clickAt = async (i, x, y) => { const p = await at(i, x, y); await page.mouse.click(...p); await sleep(150); };
    const bb = () => page.evaluate(() => PE.pages[0].anns.map(a => peBBox(a)));
    const PW = await page.evaluate(() => peDims(PE.pages[0]).W);
    await page.click('.pe-tb [data-tool="rect"]'); await drag(0, 100, 200, 200, 260); await drag(0, 300, 300, 400, 380);
    await page.click('.pe-tb [data-tool="select"]');
    check28('工具列有吸附開關且預設開啟', await page.evaluate(() => PE.snap === true) && await page.$('#peSnap.on') !== null);
    // 第一個框中心 y=230，第二個 y=340；把第一個往下拖 107（差 3pt 內）
    let a0 = (await bb())[0], s = await at(0, 150, 230), e1 = await at(0, 150 + 20, 230 + 107);
    await page.mouse.move(...s); await page.mouse.down(); await page.mouse.move(...e1, { steps: 6 }); await sleep(100);
    check28('拖曳中顯示參考線', await page.evaluate(() => !!PE.guides && PE.guides.ys.length > 0) && (await page.$$('.pe-guide')).length > 0);
    await page.mouse.up(); await sleep(150);
    let b = await bb();
    check28('靠近其他物件的中心時自動吸附（垂直置中對齊）', Math.abs(b[0].y + b[0].h / 2 - (b[1].y + b[1].h / 2)) < 0.01, JSON.stringify(b));
    check28('放開後參考線消失', (await page.$$('.pe-guide')).length === 0);
    // 靠近頁面正中線
    s = await at(0, 350, 340); const tx = PW / 2 - (b[1].x + b[1].w / 2) + 3;
    await page.mouse.move(...s); await page.mouse.down(); await page.mouse.move(s[0] + tx * z, s[1], { steps: 6 }); await page.mouse.up(); await sleep(150);
    b = await bb(); check28('靠近頁面正中線時吸附', Math.abs(b[1].x + b[1].w / 2 - PW / 2) < 0.01, JSON.stringify(b));
    // Alt 暫時不吸附
    s = await at(0, PW / 2, 340); const before = (await bb())[1];
    await page.keyboard.down('Alt'); await page.mouse.move(...s); await page.mouse.down(); await page.mouse.move(s[0] + 3 * z, s[1], { steps: 4 }); await page.mouse.up(); await page.keyboard.up('Alt'); await sleep(150);
    check28('按住 Alt 不吸附', Math.abs((await bb())[1].x - before.x - 3) < 0.6, JSON.stringify(await bb()));
    // 關閉開關
    await page.click('#peSnap'); await sleep(150);
    check28('關閉吸附後狀態改變', await page.evaluate(() => PE.snap === false) && await page.$('#peSnap.on') === null);
    a0 = (await bb())[0]; s = await at(0, 150, a0.y + a0.h / 2 - 0); const yy = (await bb())[1];
    await page.mouse.move(...s); await page.mouse.down(); await page.mouse.move(s[0], s[1] + (yy.y + yy.h / 2 - (a0.y + a0.h / 2) + 3) * z, { steps: 5 }); await page.mouse.up(); await sleep(150);
    b = await bb(); check28('關閉後不再吸附', Math.abs((b[0].y + b[0].h / 2) - (b[1].y + b[1].h / 2) - 3) < 0.6, JSON.stringify(b));
    await page.click('#peSnap'); await sleep(100);
    // 文字打到一半，直接點另一個工具
    await page.click('.pe-tb [data-tool="text"]'); await clickAt(0, 120, 450); await page.waitForSelector('.pe-ta'); await page.keyboard.type('測試文字');
    await page.click('.pe-tb [data-tool="rect"]'); await sleep(400);
    check28('打字到一半點其他工具：一次就切換', await page.evaluate(() => PE.tool === 'rect' && !PE.editing) && await page.$('.pe-tb [data-tool="rect"].on') !== null);
    check28('切換時文字保留', await page.evaluate(() => PE.pages[0].anns.some(a => a.type === 'text' && a.text === '測試文字')));
    await page.click('.pe-tb [data-tool="text"]'); await clickAt(0, 120, 520); await page.waitForSelector('.pe-ta');
    await page.click('.pe-tb [data-tool="line"]'); await sleep(400);
    check28('沒打字就切換：空框自動刪除、工具切換', await page.evaluate(() => PE.tool === 'line' && PE.pages[0].anns.filter(a => a.type === 'text').length === 1));
    await page.click('#peReset'); await sleep(200); if (await page.isVisible('.modal')) await page.click('.modal .btn.primary');
  }

  // 5i. v2.9：選字型（字型資料夾與子資料夾裡的字型各自成為選項）
  {
    const check29 = (n, ok, extra) => check('PDF 編輯 v2.9：' + n, ok, extra);
    const fd = path.join(W, 'root', '字型'), gf = '/usr/share/fonts/truetype/google-fonts/ofl';
    fs.mkdirSync(path.join(fd, '其他字型'), { recursive: true });
    fs.copyFileSync(path.join(gf, 'opensans', 'OpenSans[wdth,wght].ttf'), path.join(fd, 'A_Default-Regular.ttf'));
    fs.copyFileSync(path.join(gf, 'gelasio', 'Gelasio[wght].ttf'), path.join(fd, '其他字型', 'NotoSerifCJKtc-Regular.ttf'));
    await page.click('nav button:has-text("PDF 編輯")'); await sleep(300);
    if (await page.isVisible('#peReset')) { await page.click('#peReset'); await sleep(200); if (await page.isVisible('.modal')) await page.click('.modal .btn.primary'); }
    await page.waitForSelector('.pe-empty');
    const fc = page.waitForEvent('filechooser'); await page.click('.pe-empty button:has-text("選擇 PDF 檔")');
    await (await fc).setFiles([path.join(W, 'pdf/A.pdf')]);
    await page.waitForFunction(() => PE.pages.length >= 1, null, { timeout: 20000 });
    await page.evaluate(async () => { PE.font = undefined; PE.fk = PE.fkB = null; PE.fonts = []; await peLoadFont(); peToolbar(); });
    const fl = await page.evaluate(() => PE.fonts.map(f => `${f.label}${f.isDef ? '*' : ''}`));
    check29('字型清單包含預設字型與子資料夾的字型', fl.length >= 2 && fl.some(x => x.endsWith('*')) && fl.includes('思源宋體'), JSON.stringify(fl));
    await page.dblclick('.pe-card >> nth=0'); await page.waitForSelector('.pe-page'); await sleep(500);
    await page.evaluate(() => { PE.zoom = 0.8; peRender(); }); await sleep(600);
    await page.click('.pe-tb [data-tool="text"]');
    check29('文字工具列有字型選單', await page.$('.pe-tb select.pe-fontsel') !== null);
    const b = await (await page.$('.pe-page >> nth=0 >> .pe-ov')).boundingBox();
    await page.mouse.click(b.x + 120, b.y + 120); await page.waitForSelector('.pe-ta'); await page.keyboard.type('Hello 字型'); await page.keyboard.press('Escape'); await sleep(200);
    await page.click('.pe-tb [data-tool="select"]'); await page.mouse.click(b.x + 130, b.y + 128); await sleep(200);
    await page.selectOption('.pe-tb select.pe-fontsel', '思源宋體'.length ? await page.evaluate(() => PE.fonts.find(f => !f.isDef).key) : ''); await sleep(600);
    check29('選字型後標註記下字型並載入', await page.evaluate(() => { const a = PE.pages[0].anns.find(x => x.type === 'text'); const f = PE.fonts.find(x => x.key === a.font); return !!a.font && !!f && !!f.fk; }));
    check29('畫面用該字型顯示', await page.evaluate(() => { const t = document.querySelector('.pe-page text.pe-txt'); return !!t && /PdfEd_/.test(t.getAttribute('style') || ''); }));
    const w1 = await page.evaluate(() => { const a = PE.pages[0].anns.find(x => x.type === 'text'); return peMeasure(a.text, 14, false, a.font); });
    const w0 = await page.evaluate(() => { const a = PE.pages[0].anns.find(x => x.type === 'text'); return peMeasure(a.text, 14, false, ''); });
    check29('不同字型量出的字寬不同（排版跟著字型）', Math.abs(w1 - w0) > 0.5, `${w0} vs ${w1}`);
    const ok = await page.evaluate(async () => { try { const out = await peBuildPdf(() => {}); return out && (out.length || out.byteLength || (out.bytes && out.bytes.length)) > 1000; } catch (e) { return String(e); } });
    check29('匯出 PDF 成功（含選用的字型）', ok === true, String(ok));
    // v3.0：每頁一個檔
    const dn = await page.evaluate(() => { const g = { g: 'x', prefix: 'F-', start: 1, digits: 2, total: true, name: '系統圖/A' }; const old = PE.pages[0].num; PE.pages[0].num = g; const r = [pePageName(PE.pages[0]), peUniqueNames(['a', 'a', 'A']).join()]; PE.pages[0].num = old; return r; });
    check29('每頁檔名：頁碼＋圖名、去總頁數與斜線', dn[0] === 'F-01系統圖_A', dn[0]);
    check29('每頁檔名：重複自動加編號', dn[1] === 'a,a(2),A(3)', dn[1]);
    const ex = await page.evaluate(async () => { const w = [], o = [pePickOut, writeFile, fileExists]; pePickOut = async () => ({ name: 't' }); writeFile = async (d, n, b) => { w.push([n, b.size]); }; fileExists = async () => false;
      PE.keepRec = false; const p = peExportEach(PE.pages, 'x'); const wait = () => new Promise(r => setTimeout(r, 300)); await wait(); document.querySelector('.modal .btn.primary').click();
      for (let i = 0; i < 60 && !document.querySelector('.modal .pe-files'); i++) await wait(); document.querySelector('.modal .btn').click(); await p; [pePickOut, writeFile, fileExists] = o; return { n: w.length, pages: PE.pages.length, ok: w.every(x => x[0].endsWith('.pdf') && x[1] > 500) }; });
    check29('每頁各匯出一個 PDF', ex.n === ex.pages && ex.ok, JSON.stringify(ex));
    // v3.3：檔名前面加字
    const px = await page.evaluate(async () => { const w = [], o = [pePickOut, writeFile, fileExists]; pePickOut = async () => ({ name: 't' }); writeFile = async (d, n) => { w.push(n); }; fileExists = async () => false;
      PE.keepRec = false; const wait = () => new Promise(r => setTimeout(r, 300));
      const p = peExportEach([PE.pages[0]], 'x'); await wait();
      const base = document.querySelector('.modal .pe-each').value, i = document.querySelector('.modal .pe-prefix'); i.value = '15○○醫院-'; i.dispatchEvent(new Event('input'));
      const shown = document.querySelector('.modal .pe-pre').textContent; document.querySelector('.modal .btn.primary').click();
      for (let k = 0; k < 60 && !document.querySelector('.modal .pe-files'); k++) await wait(); document.querySelector('.modal .btn').click(); await p;
      const p2 = peExportEach([PE.pages[0]], 'x'); await wait(); const kept = document.querySelector('.modal .pe-prefix').value; document.querySelector('.modal .btn').click(); await p2;
      [pePickOut, writeFile, fileExists] = o; ls.set('peEachPrefix', ''); return { base, shown, kept, w }; });
    check('PDF 編輯 v3.3：檔名前面加字', px.shown === '15○○醫院-' && px.w[0] === `15○○醫院-${px.base}.pdf`, JSON.stringify(px));
    check('PDF 編輯 v3.3：下次帶出上次的字', px.kept === '15○○醫院-', px.kept);
    // 重新開始後復原字型清單，避免影響其他測試
    await page.click('#peReset'); await sleep(200); if (await page.isVisible('.modal')) await page.click('.modal .btn.primary');
    fs.rmSync(path.join(fd, 'A_Default-Regular.ttf'), { force: true }); fs.rmSync(path.join(fd, '其他字型'), { recursive: true, force: true });
    await page.evaluate(() => { PE.font = undefined; PE.fk = PE.fkB = null; PE.fonts = []; });
  }

  // 5j. v3.2：空白鍵拖曳、直接覆蓋紀錄檔、滑動不空白
  {
    const check32 = (n, ok, extra) => check('PDF 編輯 v3.2：' + n, ok, extra);
    const { execFileSync } = require('child_process');
    const big = path.join(W, 'pdf', 'big.pdf');
    execFileSync('python3', ['-c', `
import sys, random
from reportlab.pdfgen import canvas
c = canvas.Canvas(sys.argv[1], pagesize=(2384, 1684))
random.seed(1)
for p in range(30):
    for i in range(1500):
        x, y = random.random()*2300, random.random()*1600
        c.line(x, y, x+80, y+random.random()*40)
    c.setFont('Helvetica', 90); c.drawString(200, 800, 'SHEET %d' % (p+1)); c.rect(40, 40, 2304, 1604); c.showPage()
c.save()`, big]);
    const reset = async () => { if (await page.isVisible('#peReset')) { await page.click('#peReset'); await sleep(200); if (await page.isVisible('.modal')) await page.click('.modal .btn.primary'); } await page.waitForSelector('.pe-empty'); };
    await page.click('nav button:has-text("PDF 編輯")'); await sleep(300); await reset();
    let fc = page.waitForEvent('filechooser'); await page.click('.pe-empty button:has-text("選擇 PDF 檔")'); await (await fc).setFiles([big]);
    await page.waitForFunction(() => PE.pages.length === 30, null, { timeout: 30000 });
    await page.click('.pe-seg button:has-text("編輯")');
    const t0 = Date.now();
    await page.waitForFunction(() => PE.pages.every(p => PE.pv.get(peViewKey(p))), null, { timeout: 120000 });
    console.log('INFO 30 頁 A1 預覽完成秒數', ((Date.now() - t0) / 1000).toFixed(1));
    // 跳到沒看過的地方，下一個畫面更新時就要有內容
    const inked = `(() => { const sc = $('#peScroll'), r = sc.getBoundingClientRect(); return [...sc.querySelectorAll('.pe-page')].filter(el => { const b = el.getBoundingClientRect(); return b.bottom > r.top && b.top < r.bottom; })
      .map(el => { const c = el.querySelector('canvas'); const t = document.createElement('canvas'); t.width = 100; t.height = 70; const x = t.getContext('2d'); x.drawImage(c, 0, 0, 100, 70); return x.getImageData(0, 0, 100, 70).data.some((v, i) => i % 4 === 3 && v > 0); }); })()`;
    const jumps = [];
    for (const f of [0.5, 0.95, 0.2, 0.7, 0]) jumps.push(...await page.evaluate(([f, code]) => new Promise(res => { const sc = $('#peScroll'); sc.scrollTop = f * (sc.scrollHeight - sc.clientHeight); requestAnimationFrame(() => res(eval(code))); }), [f, inked]));
    check32('快速跳頁時看得到的頁面都不是空白', jumps.length >= 5 && jumps.every(Boolean), JSON.stringify(jumps));
    const sharp = `(() => { const sc = $('#peScroll'), r = sc.getBoundingClientRect(); return [...sc.querySelectorAll('.pe-page')].filter(el => { const b = el.getBoundingClientRect(); return b.bottom > r.top && b.top < r.bottom; }).every(el => { const c = el.querySelector('canvas'); return c.dataset.sharp && c.dataset.z === String(PE.zoom); }); })()`;
    await page.evaluate(() => { const sc = $('#peScroll'); sc.scrollTop = sc.scrollHeight / 2; });
    await page.waitForFunction(sharp, null, { timeout: 30000 });
    check32('停下來後看得到的頁面變清晰', true);
    const mem = await page.evaluate(() => [...document.querySelectorAll('.pe-page canvas')].filter(c => c.dataset.sharp).reduce((a, c) => a + c.width * c.height, 0));
    check32('清晰頁面的記憶體在額度內', mem < 75e6, String(mem));
    await page.evaluate(() => peZoom(1.5)); await page.waitForFunction(sharp, null, { timeout: 30000 });
    check32('放大後重新變清晰', true);
    const kept = await page.evaluate(() => { const c = [...document.querySelectorAll('.pe-page canvas')].find(c => c.dataset.sharp); peRender(); return c.isConnected; });
    check32('畫面重畫時沿用已畫好的頁面', kept);
    // 空白鍵拖曳
    await page.click('.pe-tb [data-tool="rect"]'); // 焦點留在按鈕上、畫框工具
    const sb = await (await page.$('#peScroll')).boundingBox(), cx = sb.x + sb.width / 2, cy = sb.y + sb.height / 2;
    const pos = () => page.evaluate(() => ({ l: $('#peScroll').scrollLeft, t: $('#peScroll').scrollTop, n: PE.pages.reduce((a, p) => a + p.anns.length, 0), tool: PE.tool }));
    const p0 = await pos();
    await page.keyboard.down(' ');
    check32('按住空白鍵游標變手掌', await page.evaluate(() => getComputedStyle(document.querySelector('.pe-ov')).cursor === 'grab'));
    await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx - 150, cy - 200, { steps: 5 }); await page.mouse.up();
    await page.keyboard.up(' ');
    const p1 = await pos();
    check32('空白鍵＋拖曳可移動頁面且不會畫出東西', Math.abs(p1.t - p0.t - 200) < 3 && p1.l > p0.l && p1.n === 0 && p1.tool === 'rect', JSON.stringify([p0, p1]));
    await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx + 100, cy + 80, { steps: 4 }); await page.mouse.up();
    check32('放開空白鍵後回到原本工具', (await pos()).n === 1);
    await page.click('.pe-tb [data-tool="text"]'); await page.mouse.click(cx - 200, cy - 100); await page.waitForSelector('.pe-ta'); await page.keyboard.type('a b');
    check32('打字時空白鍵照常打空格', await page.textContent('.pe-ta') === 'a b');
    // 存紀錄：第一次選位置，之後直接覆蓋（打字中按 Ctrl+S 也可以）
    const out = path.join(W, 'rec32'); fs.mkdirSync(out, { recursive: true }); pick = out;
    await page.keyboard.press('Control+s'); await page.waitForSelector('.modal .pe-name');
    await page.fill('.modal .pe-name', 'r32'); await page.click('.modal button:has-text("選擇資料夾並存檔")');
    const rf = path.join(out, 'r32.pdfedit');
    for (let i = 0; i < 100 && !fs.existsSync(rf); i++) await sleep(200);
    await page.waitForFunction(() => !PE.saving);
    const size0 = fs.readFileSync(rf);
    check32('第一次存紀錄', size0.length > 1000 && await page.isVisible('#peSaveAs'));
    await page.evaluate(() => { pePush(); PE.pages[1].rot = 90; peRender(); });
    await page.click('#peSaveRec'); await page.waitForFunction(() => !PE.saving && !PE.dirty);
    check32('再按存紀錄直接覆蓋、不再詢問', !(await page.isVisible('.modal')) && !fs.readFileSync(rf).equals(size0) && fs.readdirSync(out).length === 1);
    pick = path.join(W, 'rec32b'); fs.mkdirSync(pick, { recursive: true });
    await page.keyboard.press('Control+Shift+S'); await page.waitForSelector('.modal .pe-name');
    await page.fill('.modal .pe-name', 'r32b'); await page.click('.modal button:has-text("選擇資料夾並存檔")');
    await page.waitForFunction(() => !PE.saving && PE.rec.name === 'r32b.pdfedit');
    check32('另存會存成新檔並改用新檔', fs.existsSync(path.join(pick, 'r32b.pdfedit')));
    // 開啟既有紀錄後按 Ctrl+S，直接寫回同一個檔（用瀏覽器的私有儲存區模擬選到的檔案）
    await reset();
    await page.evaluate(async b64 => {
      const root = await navigator.storage.getDirectory(), fh = await root.getFileHandle('open32.pdfedit', { create: true });
      const w = await fh.createWritable(); await w.write(Uint8Array.from(atob(b64), c => c.charCodeAt(0))); await w.close();
      window.showOpenFilePicker = async () => [fh]; window.__fh = fh;
    }, size0.toString('base64'));
    await page.click('.pe-empty button:has-text("開啟編輯紀錄")');
    await page.waitForFunction(() => PE.pages.length === 30 && PE.rec, null, { timeout: 30000 });
    await page.evaluate(() => { pePush(); PE.pages.pop(); peRender(); });
    await page.keyboard.press('Control+s'); await page.waitForFunction(() => !PE.saving && !PE.dirty, null, { timeout: 30000 });
    const n = await page.evaluate(async () => { const z = await JSZip.loadAsync(await (await __fh.getFile()).arrayBuffer()); return JSON.parse(await z.file('edit.json').async('string')).pages.length; });
    check32('開啟的紀錄檔直接覆蓋回原檔', n === 29 && !(await page.isVisible('.modal')), String(n));
    await reset();
    check32('重新開始後不再指向舊紀錄檔', await page.evaluate(() => PE.rec === null && PE.pv.size === 0));
    await page.evaluate(() => { window.showOpenFilePicker = undefined; PE.tool = 'select'; });
  }

  // 5k. v3.4：點一下打勾、編輯跳到打勾頁、匯入插在指定位置、有蓋章／沒蓋章
  {
    const { execFileSync } = require('child_process');
    const check34 = (n, ok, extra) => check('PDF 編輯 v3.4：' + n, ok, extra);
    const order = () => page.evaluate(() => PE.pages.map(p => p.src ? PE.srcs[p.src].name.replace('.pdf', '') + (p.idx + 1) : 'blank').join());
    const selIdx = () => page.evaluate(() => PE.pages.map((p, i) => PE.sel.has(p.id) ? i : -1).filter(i => i >= 0).join());
    const shot = async n => { if (process.env.E2E_SHOTS) await page.screenshot({ path: path.join(process.env.E2E_SHOTS, n + '.png') }); };
    await page.click('nav button:has-text("PDF 編輯")'); await sleep(300);
    if (await page.isVisible('#peReset')) { await page.click('#peReset'); await sleep(200); if (await page.isVisible('.modal')) await page.click('.modal .btn.primary'); }
    await page.waitForSelector('.pe-empty');
    let fc = page.waitForEvent('filechooser'); await page.click('.pe-empty button:has-text("選擇 PDF 檔")');
    await (await fc).setFiles(path.join(W, 'pdf/A.pdf'));
    await page.waitForFunction(() => PE.pages.length === 2 && document.querySelectorAll('.pe-thumb canvas').length === 2);
    await page.click('.pe-card >> nth=0'); await page.click('.pe-card >> nth=1');
    check34('點頁面就多選，不清掉前面的', await selIdx() === '0,1', await selIdx());
    await page.click('.pe-card >> nth=0');
    check34('再點一次取消那一頁', await selIdx() === '1', await selIdx());
    await shot('v34-grid');
    await page.click('.pe-gbar button:has-text("取消勾選")');
    check34('取消勾選鈕', await selIdx() === '');
    await page.click('.pe-card >> nth=0'); await page.keyboard.press('Escape');
    check34('Esc 取消勾選', await selIdx() === '');
    // 匯入插在打勾頁後面
    await page.click('.pe-card >> nth=0');
    fc = page.waitForEvent('filechooser'); await page.click('#peTop button:has-text("加入")');
    await (await fc).setFiles(path.join(W, 'pdf/B.pdf'));
    await page.waitForFunction(() => PE.pages.length === 3);
    check34('加入的檔案排在打勾頁後面', await order() === 'A1,B1,A2' && await selIdx() === '1', await order() + ' / ' + await selIdx());
    // 拖檔案到第一張縮圖前面
    await page.keyboard.press('Escape'); await sleep(400);
    const b64 = fs.readFileSync(path.join(W, 'pdf/B.pdf')).toString('base64');
    const line = await page.evaluate(b64 => {
      const dt = new DataTransfer(); dt.items.add(new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], 'B.pdf', { type: 'application/pdf' }));
      const card = document.querySelector('.pe-card'), r = card.getBoundingClientRect();
      const ev = t => card.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + 10, clientY: r.top + r.height / 2 }));
      ev('dragover'); const seen = !!document.querySelector('.pe-ins'); ev('drop'); return seen;
    }, b64);
    await page.waitForFunction(() => PE.pages.length === 4);
    check34('拖檔時顯示插入線，放開就插在那裡', line && await order() === 'B1,A1,B1,A2' && !(await page.$('.pe-ins')), line + ' ' + await order());
    // 上方「編輯」跳到打勾的頁
    await sleep(400); await page.click('.pe-card >> nth=3');
    await page.click('.pe-seg button:has-text("編輯")'); await page.waitForSelector('.pe-page'); await sleep(600);
    const at = await page.evaluate(() => { const sc = $('#peScroll'), t = sc.querySelectorAll('.pe-page')[3]; return { top: sc.scrollTop, want: Math.min(t.offsetTop - 30, sc.scrollHeight - sc.clientHeight) }; });
    check34('按「編輯」直接到打勾的那一頁', at.top > 0 && Math.abs(at.top - at.want) < 3, JSON.stringify(at));
    // 蓋章（印章庫）與一般插圖
    await page.click('.pe-tb [data-tool="stamp"]'); await page.waitForSelector('.modal .pe-stamp'); await page.click('.modal .pe-stamp'); await sleep(300);
    const box = await page.locator('.pe-ov').nth(3).boundingBox();
    await page.mouse.click(box.x + 120, box.y + 120); await sleep(200);
    fc = page.waitForEvent('filechooser'); await page.evaluate(() => peSetTool('image'));
    await (await fc).setFiles(path.join(W, 'pdf/stamp.png'));
    await page.waitForSelector('.modal .btn.primary'); await page.click('.modal .ft .btn.primary'); await sleep(400);
    await page.mouse.click(box.x + 320, box.y + 320); await sleep(300);
    const flags = await page.evaluate(() => PE.pages[3].anns.map(a => peIsStamp(a)).join());
    check34('印章庫蓋的算印章，插入的圖片不算', flags === 'true,false', flags);
    // 舊紀錄沒有記號：和印章庫的檔案一樣就認得
    const old = await page.evaluate(async () => { const a = PE.pages[3].anns[0]; delete a.stamp; PE.libStamp.clear(); await peFindLibStamps(); const ok = peIsStamp(a); return ok; });
    check34('舊紀錄裡的章認得出來', old);
    await page.evaluate(() => { PE.tool = 'select'; PE.placing = null; PE.annSel = { pid: PE.pages[3].id, ids: [PE.pages[3].anns[1].id] }; peDrawAnns(PE.pages[3]); peToolbar(); });
    check34('選到圖片有「算印章」可勾', await page.isVisible('#peIsStamp') && !(await page.isChecked('#peIsStamp')));
    await shot('v34-edit');
    // 兩種都要
    const imgs = f => JSON.parse(execFileSync('python3', [path.join(__dirname, 'pdf_check.py'), path.join(W, 'pdfout', f)]).toString()).images;
    await page.click('#peExport'); await page.waitForSelector('.modal input[name=peStamp]');
    await shot('v34-export'); pick = path.join(W, 'pdfout');
    await page.fill('.modal .pe-name', '兩版'); await page.check('.modal input[value=both]'); await page.check('.modal input[value=none]');
    if (await page.$('.modal input[value=all]')) await page.check('.modal input[value=all]');
    await page.click('.modal button:has-text("選擇資料夾並匯出")'); await page.waitForSelector('.modal .hd:has-text("匯出完成")', { timeout: 30000 }); await page.click('.modal button:has-text("關閉")');
    const w1 = imgs('兩版.pdf'), w0 = imgs('兩版(未蓋章).pdf');
    check34('合併匯出兩版：沒蓋章版只少了印章', w1[3] === 2 && w0[3] === 1 && w0.length === 4, JSON.stringify([w1, w0]));
    check34('匯出後頁面上的章還在', await page.evaluate(() => PE.pages[3].anns.length === 2 && PE.noStamp === false));
    // 每頁一個檔＋兩版
    const names = await page.evaluate(async () => {
      const o = [pePickOut, writeFile, fileExists], w = [], wait = () => new Promise(r => setTimeout(r, 100));
      pePickOut = async () => ({ name: 'x' }); writeFile = async (d, n) => { w.push(n); }; fileExists = async () => false; PE.keepRec = false;
      const p = peExportEach([PE.pages[3]], 'x', [false, true]); await wait(); document.querySelector('.modal .btn.primary').click();
      for (let k = 0; k < 80 && !document.querySelector('.modal .pe-files'); k++) await wait(); document.querySelector('.modal .btn').click(); await p;
      [pePickOut, writeFile, fileExists] = o; return w; });
    check34('每頁一個檔也能出兩版', names.length === 2 && names[1] === names[0].replace('.pdf', '(未蓋章).pdf'), JSON.stringify(names));
    await page.click('#peReset'); await sleep(200); if (await page.isVisible('.modal')) await page.click('.modal .btn.primary');
  }

  // 5l. v3.5：紀錄檔只有一份、方向鍵微調、部分文字格式、圖形填滿、只匯出有變動的檔案
  {
    const { execFileSync } = require('child_process');
    const check35 = (n, ok, extra) => check('PDF 編輯 v3.5：' + n, ok, extra);
    const shot = async n => { if (process.env.E2E_SHOTS) await page.screenshot({ path: path.join(process.env.E2E_SHOTS, n + '.png') }); };
    const dirs = ['v35rec', 'v35a', 'v35b'].map(d => path.join(W, d)); dirs.forEach(d => fs.mkdirSync(d, { recursive: true }));
    const [recDir, outA, outB] = dirs;
    await page.click('nav button:has-text("PDF 編輯")'); await sleep(300);
    if (await page.isVisible('#peReset')) { await page.click('#peReset'); await sleep(200); if (await page.isVisible('.modal')) await page.click('.modal .btn.primary'); }
    await page.waitForSelector('.pe-empty');
    let fc = page.waitForEvent('filechooser'); await page.click('.pe-empty button:has-text("選擇 PDF 檔")');
    await (await fc).setFiles(path.join(W, 'pdf/A.pdf'));
    await page.waitForFunction(() => PE.pages.length === 2 && document.querySelectorAll('.pe-thumb canvas').length === 2);
    await page.click('.pe-seg button:has-text("編輯")'); await page.waitForSelector('.pe-page'); await sleep(500);
    const at = async (x, y) => { const b = await page.locator('.pe-ov').nth(0).boundingBox(); return [b.x + x, b.y + y]; };

    // 部分文字格式
    await page.evaluate(() => { PE.keepRec = true; Object.assign(PE.styles.text, { color: '#d4202c', size: 14, bold: false, italic: false, underline: false, align: 'left', fill: null, border: false }); });
    await page.click('.pe-tb [data-tool="text"]'); await page.mouse.click(...await at(100, 120)); await page.waitForSelector('.pe-ta');
    await page.keyboard.type('ABCDEF');
    await page.keyboard.press('Home'); await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+ArrowRight'); await page.keyboard.press('Shift+ArrowRight'); await sleep(250);
    await page.click('.pe-tb .pe-sw[title="顏色"] >> nth=1');
    await page.click('.pe-tb button[title="底線"]');
    await page.click('.pe-drop[data-k=mark]'); await page.click('.pe-tb .pe-sw[title="螢光底色"] >> nth=0');
    check35('改格式時仍在打字中、選取保留', await page.evaluate(() => !!PE.ta && String(PE.ta.sel) === '1,3' && String(getSelection()) === 'BC'));
    await page.selectOption('.pe-tb select[title="字的大小"]', '24'); await sleep(150);
    check35('下拉改大小也只改選取的字', await page.evaluate(() => !!PE.ta && document.activeElement === PE.ta.el && String(getSelection()) === 'BC'));
    await shot('v35-text-editing');
    await page.click('.pe-drop[data-k=mark]'); await shot('v35-pop'); await page.click('.pe-drop[data-k=mark]');
    check35('文字工具列在視窗內放得下、色盤開合不影響選取', await page.evaluate(() => { const r = document.querySelector('.pe-tr.sub'); return r.scrollWidth <= r.clientWidth + 1 && !!PE.ta && String(getSelection()) === 'BC' && !document.querySelector('.pe-pop'); }));
    await page.keyboard.press('Escape'); await sleep(200);
    const t1 = await page.evaluate(() => { const a = PE.pages[0].anns[0]; return { text: a.text, color: a.color, u: a.underline, size: a.size, fmt: a.fmt }; });
    check35('只有選取的字變色、加底線、變大、螢光', t1.text === 'ABCDEF' && t1.color === '#d4202c' && !t1.u && t1.size === 14 && t1.fmt.length === 1 && t1.fmt[0][0] === 1 && t1.fmt[0][1] === 3
      && t1.fmt[0][2].color === '#1a5fd0' && t1.fmt[0][2].underline === true && t1.fmt[0][2].size === 24 && t1.fmt[0][2].mark === '#fff200', JSON.stringify(t1));
    check35('畫面分段顯示', (await page.locator('.pe-page >> nth=0').locator('text.pe-txt').allTextContents()).join('|') === 'A|BC|DEF');
    // 注音／中文輸入、換行、打字框內復原
    await page.click('.pe-tb [data-tool="select"]'); await sleep(500);
    await page.mouse.dblclick(...await at(130, 120)); await page.waitForSelector('.pe-ta');
    await sleep(150);
    check35('點兩下進入打字，游標在最後、不反白', await page.evaluate(() => String(getSelection()) === '' && String(PE.ta.sel) === '6,6'));
    await page.keyboard.press('Enter');
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.imeSetComposition', { text: 'ㄒㄧㄠ', selectionStart: 3, selectionEnd: 3 });
    await cdp.send('Input.insertText', { text: '消防' }); await sleep(100);
    await page.keyboard.type('OK');
    check35('打字框：換行與中文輸入', await page.evaluate(() => PE.ta.d.text === 'ABCDEF\n消防OK'), await page.evaluate(() => JSON.stringify(PE.ta.d.text)));
    await sleep(700); await page.keyboard.type('!'); await page.keyboard.press('Control+z');
    check35('打字框內 Ctrl+Z', await page.evaluate(() => PE.ta.d.text === 'ABCDEF\n消防OK'), await page.evaluate(() => JSON.stringify(PE.ta.d.text)));
    await page.keyboard.press('Control+a'); await sleep(250);
    await page.click('.pe-tb button[title="粗體"]');
    await page.keyboard.press('Escape'); await sleep(200);
    check35('全選改格式＝整個文字框', await page.evaluate(() => { const a = PE.pages[0].anns[0]; return a.bold === true && a.text === 'ABCDEF\n消防OK' && a.fmt.every(f => !('bold' in f[2])); }));

    // 方向鍵
    await page.evaluate(() => { PE.tool = 'select'; PE.annSel = { pid: PE.pages[0].id, ids: [PE.pages[0].anns[0].id] }; peDrawAnns(PE.pages[0]); peToolbar(); document.activeElement.blur(); });
    const pos = () => page.evaluate(() => [PE.pages[0].anns[0].x, PE.pages[0].anns[0].y, PE.undo.length]);
    const p0 = await pos();
    await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('Shift+ArrowDown');
    const p1 = await pos();
    check35('方向鍵移 1 點、Shift 移 10 點，連按算一步復原', Math.abs(p1[0] - p0[0] - 2) < 1e-6 && Math.abs(p1[1] - p0[1] - 10) < 1e-6 && p1[2] === p0[2] + 1, JSON.stringify([p0, p1]));
    await page.keyboard.press('Control+z'); await sleep(200);
    check35('方向鍵的移動可復原', (await pos())[0] === p0[0]);

    // v3.5.1：exe 版開啟的紀錄檔（真的檔案物件）要先按確定取得同意，才能覆蓋
    await page.evaluate(() => {
      const st = window.__rec = { granted: false, wrote: false, done: null, prev: PE.rec, native: !!NATIVE };
      PE.rec = { name: 'r.pdfedit', fh: {
        queryPermission: async () => st.granted ? 'granted' : 'prompt',
        requestPermission: async () => { st.granted = navigator.userActivation.isActive; return st.granted ? 'granted' : 'denied'; },
        createWritable: async () => { if (!st.granted) throw new Error('User activation is required'); return { write: async () => { st.wrote = true; }, close: async () => {} }; } } };
      peRecStore(null, 'r').then(n => st.done = n, e => st.done = 'ERR ' + e.message);
    });
    await sleep(500);
    if (await page.isVisible('.modal .btn.primary')) await page.click('.modal .btn.primary');
    await page.waitForFunction(() => window.__rec.done !== null, null, { timeout: 10000 });
    const rec = await page.evaluate(() => { const st = window.__rec; PE.rec = st.prev; return { native: st.native, wrote: st.wrote, done: st.done }; });
    check35('exe 版覆蓋原紀錄檔前先取得同意', rec.native && rec.wrote && rec.done === 'r.pdfedit', JSON.stringify(rec));

    // 圖形填滿
    await page.click('.pe-tb [data-tool="rect"]');
    await page.mouse.move(...await at(100, 300)); await page.mouse.down(); await page.mouse.move(...await at(260, 400), { steps: 4 }); await page.mouse.up(); await sleep(150);
    await page.click('.pe-tb [data-tool="select"]'); await page.mouse.click(...await at(180, 350)); await sleep(200);
    await page.click('.pe-drop[data-k=fill]'); await page.click('.pe-tb .pe-sw[title="填滿顏色"] >> nth=2'); await sleep(100);
    check35('框線可以填滿', await page.evaluate(() => { const a = PE.pages[0].anns[1]; return a.type === 'rect' && a.fill === '#1a5fd0' && (a.fillOp || 1) === 1; }));
    await page.click('.pe-tb .pe-op[data-op="0.4"]'); await sleep(150);
    check35('可改半透明', await page.evaluate(() => PE.pages[0].anns[1].fillOp === 0.4 && !!document.querySelector('.pe-page path[fill-opacity="0.4"]')));
    await shot('v35-fill');

    // 紀錄檔：先存一份，再匯出到別的資料夾、用別的檔名
    pick = recDir;
    await page.click('#peSaveRec'); await page.waitForSelector('.modal .pe-name'); await page.fill('.modal .pe-name', '原紀錄'); await page.click('.modal button:has-text("選擇資料夾並存檔")'); await sleep(1500);
    const recFile = path.join(recDir, '原紀錄.pdfedit'), m0 = fs.statSync(recFile).mtimeMs;
    const exportEach = async () => {
      await page.click('#peExport'); await page.waitForSelector('.modal input[value=each]');
      await page.check('.modal input[value=each]'); if (await page.$('.modal input[value=all]')) await page.check('.modal input[value=all]');
      await page.click('.modal button:has-text("選擇資料夾並匯出")'); await page.waitForSelector('.modal input.pe-each');
      await page.fill('.modal .pe-prefix', ''); await page.fill('.modal input.pe-each >> nth=0', '甲'); await page.fill('.modal input.pe-each >> nth=1', '乙');
      await page.click('.modal button:has-text("選擇資料夾")');
    };
    const done = async () => { await page.waitForSelector('.modal .hd:has-text("已匯出")', { timeout: 30000 }); await page.click('.modal button:has-text("關閉")'); };
    pick = outA; await sleep(50); await exportEach(); await done();
    check35('匯出不另存紀錄檔', !fs.readdirSync(outA).some(f => f.endsWith('.pdfedit')), fs.readdirSync(outA).join());
    check35('匯出直接覆蓋原紀錄檔', fs.statSync(recFile).mtimeMs > m0 && fs.readdirSync(recDir).join() === '原紀錄.pdfedit', fs.readdirSync(recDir).join());
    const colors = JSON.parse(execFileSync('python3', [path.join(__dirname, 'pdf_check.py'), path.join(outA, '甲.pdf'), JSON.stringify([[0, 0, 0, 595, 842]])]).toString());
    check35('匯出的 PDF 有部分藍字與半透明填色', colors.boxes[0].navy > 50 && colors.boxes[0].red > 50 && colors.boxes[0].tint > 3000, JSON.stringify(colors.boxes));
    // 只改第 2 頁後再匯出
    const mA = fs.statSync(path.join(outA, '甲.pdf')).mtimeMs, mB = fs.statSync(path.join(outA, '乙.pdf')).mtimeMs;
    await page.evaluate(() => { pePush(); PE.pages[1].anns.push({ id: 'z1', type: 'rect', x: 50, y: 50, w: 80, h: 40, color: '#d4202c', width: 2, dash: 'solid' }); peRender(); });
    await sleep(300); await exportEach();
    await page.waitForSelector('.modal .pe-picklist');
    const ticks = () => page.$$eval('.modal .pe-picklist input', l => l.map(x => x.checked).join());
    check35('清單只預先勾有變動的檔案', await ticks() === 'false,true', await ticks());
    await shot('v35-pick');
    await page.click('.modal button:has-text("匯出勾選的檔案")'); await done();
    check35('沒變動的檔案沒有重寫', fs.statSync(path.join(outA, '甲.pdf')).mtimeMs === mA && fs.statSync(path.join(outA, '乙.pdf')).mtimeMs > mB);
    // 換資料夾＝檔案不存在，要全部匯出
    pick = outB; await exportEach(); await page.waitForSelector('.modal .pe-files, .modal .pe-picklist');
    if (await page.$('.modal .pe-picklist')) { check35('換資料夾時全部勾選', await ticks() === 'true,true', await ticks()); await page.click('.modal button:has-text("匯出勾選的檔案")'); }
    await done();
    check35('新資料夾兩個檔都有', fs.readdirSync(outB).filter(f => f.endsWith('.pdf')).length === 2, fs.readdirSync(outB).join());
    // 重新打開紀錄：記得上次匯出的狀態與部分格式
    await page.click('#peReset'); await sleep(200); if (await page.isVisible('.modal')) await page.click('.modal .btn.primary');
    await page.waitForSelector('.pe-empty');
    fs.copyFileSync(recFile, path.join(W, 'pdf', 'v35.pdfedit'));
    await page.evaluate(() => { window.showOpenFilePicker = undefined; });
    fc = page.waitForEvent('filechooser'); await page.click('.pe-empty button:has-text("開啟編輯紀錄")'); await (await fc).setFiles(path.join(W, 'pdf', 'v35.pdfedit'));
    await page.waitForFunction(() => PE.pages.length === 2, null, { timeout: 20000 }); await sleep(500);
    check35('紀錄檔保留部分格式與匯出狀態', await page.evaluate(() => PE.pages[0].anns[0].fmt.length === 1 && Object.keys(PE.exp).length >= 4));
    pick = outA; await exportEach(); await page.waitForSelector('.modal .pe-picklist');
    check35('重開後沒改就都不勾', await ticks() === 'false,false', await ticks());
    await page.click('.modal button:has-text("取消")'); await sleep(200);
    await page.click('#peReset'); await sleep(200); if (await page.isVisible('.modal')) await page.click('.modal .btn.primary');
    // 分割匯出也只匯出有變動的
    await page.waitForSelector('.pe-empty');
    fc = page.waitForEvent('filechooser'); await page.click('.pe-empty button:has-text("選擇 PDF 檔")');
    await (await fc).setFiles([path.join(W, 'pdf/D.pdf'), path.join(W, 'pdf/E.pdf')]);
    await page.waitForFunction(() => PE.pages.length === 4);
    const outS = path.join(W, 'v35s'); fs.mkdirSync(outS, { recursive: true }); pick = outS;
    const exportSplit = async () => {
      await page.click('#peExport'); await page.waitForSelector('.modal input[value=one]');
      await page.check('.modal input[value=one]'); await page.fill('.modal .pe-name', '分割'); await page.fill('.modal .pe-lim', '1.5'); await page.check('.modal input[value=split]');
      if (await page.$('.modal input[value=all]')) await page.check('.modal input[value=all]');
      await page.click('.modal button:has-text("選擇資料夾並匯出")');
    };
    const finish = async () => {
      for (let k = 0; k < 120; k++) { // 單頁太大時照原樣
        if (await page.isVisible('.modal .hd:has-text("匯出完成")')) break;
        if (await page.isVisible('.modal .hd:has-text("太大")')) await page.click('.modal .ft .btn.primary');
        await sleep(500);
      }
      await page.click('.modal button:has-text("關閉")');
    };
    await exportSplit(); await finish();
    const parts = fs.readdirSync(outS).filter(f => f.endsWith('.pdf')).sort();
    const mt = () => parts.map(f => fs.statSync(path.join(outS, f)).mtimeMs), m1 = mt();
    await page.evaluate(() => { pePush(); PE.pages[3].anns.push({ id: 'z2', type: 'rect', x: 50, y: 50, w: 80, h: 40, color: '#d4202c', width: 2, dash: 'solid' }); peRender(); });
    await sleep(300); await exportSplit();
    for (let k = 0; k < 120 && !(await page.isVisible('.modal .pe-picklist')); k++) { if (await page.isVisible('.modal .hd:has-text("太大")')) await page.click('.modal .ft .btn.primary'); await sleep(500); }
    const tk = await page.$$eval('.modal .pe-picklist input', l => l.map(x => x.checked));
    check35('分割匯出只勾有變動的那一份', parts.length > 1 && tk.length === parts.length && tk.filter(Boolean).length === 1, JSON.stringify([parts, tk]));
    await page.click('.modal button:has-text("匯出勾選的檔案")'); await finish();
    check35('分割匯出沒變動的檔沒有重寫', mt().filter((t, i) => t !== m1[i]).length === 1);
    await page.click('#peReset'); await sleep(200); if (await page.isVisible('.modal')) await page.click('.modal .btn.primary');
  }

  // 5m. v3.6：快速簽章（假圖檔、假姓名）
  {
    const { execFileSync } = require('child_process');
    const check36 = (n, ok, extra) => check('快速簽章：' + n, ok, extra);
    const qs = path.join(W, 'qs'), out = path.join(qs, 'out'); fs.mkdirSync(out, { recursive: true });
    execFileSync('python3', ['-c', `
import sys
from PIL import Image
from reportlab.pdfgen import canvas
d = sys.argv[1]
for n, size, col in (('王測試-執業章&簽名', (600, 300), (220, 0, 0, 255)), ('王測試-執業章', (400, 400), (0, 0, 220, 255)), ('竣工圖章', (700, 300), (0, 160, 0, 255))):
    Image.new('RGBA', size, col).save(d + '/' + n + '.png')
for name, sizes in (('plan', [(2384, 1684)] * 2), ('mix', [(2384, 1684), (1191, 842)])):
    c = canvas.Canvas(d + '/' + name + '.pdf')
    for wh in sizes:
        c.setPageSize(wh); c.rect(31.9, 160, 248.7, 188.4); c.showPage()
    c.save()
`, qs]);
    await page.click('nav button:has-text("PDF 編輯")'); await sleep(300);
    const reset = async () => { if (await page.isVisible('#peReset')) { await page.click('#peReset'); await sleep(200); if (await page.isVisible('.modal')) await page.click('.modal .btn.primary'); } await page.waitForSelector('.pe-empty'); };
    await reset();
    await page.click('.pe-empty button:has-text("快速簽章")'); await page.waitForSelector('.modal .hd:has-text("快速簽章")');
    check36('沒有圖檔時請使用者放入', (await page.textContent('.modal .bd')).includes('還沒有簽章圖檔') && !(await page.isVisible('.modal button:has-text("並蓋章")')));
    let fc = page.waitForEvent('filechooser'); await page.click('.modal button:has-text("放入圖檔")');
    await (await fc).setFiles(['王測試-執業章&簽名', '王測試-執業章', '竣工圖章'].map(n => ({ name: n + '.png', mimeType: 'image/png', buffer: fs.readFileSync(path.join(qs, n + '.png')) })));
    await page.waitForSelector('.modal input[name=peSignWho]');
    check36('圖檔放進系統資料夾', fs.readdirSync(path.join(W, 'root', '簽章圖')).length === 3, String(fs.readdirSync(path.join(W, 'root', '簽章圖'))));
    const sign = async (kind, file) => {
      await page.check(`.modal input[name=peSignKind][value="${kind}"]`);
      if (file) { const f = page.waitForEvent('filechooser'); await page.click('.modal button:has-text("並蓋章")'); await (await f).setFiles(path.join(qs, file)); }
      else await page.click('.modal .ft button:has-text("蓋章")');
    };
    await sign('竣工', 'plan.pdf');
    await page.waitForFunction(() => PE.pages.length === 2 && PE.pages[1].anns.length === 2); await sleep(500);
    const boxes = () => page.evaluate(() => PE.pages.map(p => p.anns.map(a => [a.x, a.y, a.w, a.h].map(v => Math.round(v * 10) / 10))));
    const b = await boxes(), want = [[[54.4, 1366.4, 255.1, 127.6], [49.2, 1345.4, 231.4, 99.2]], [[54.4, 1366.4, 127.6, 127.6], [49.2, 1345.4, 231.4, 99.2]]];
    check36('位置與尺寸和原工具相同', b.every((p, i) => p.every((r, j) => r.every((v, k) => Math.abs(v - want[i][j][k]) < 0.15))), JSON.stringify(b));
    check36('進到編輯畫面、檔名加 _簽證', await page.evaluate(() => PE.mode === 'edit' && PE.name === 'plan_簽證'));
    // 換成圖審重蓋：不重複
    await page.click('#peQuickSign'); await page.waitForSelector('.modal input[name=peSignWho]');
    await sign('圖審'); await sleep(600);
    check36('重蓋會換掉上次的章', (await boxes()).every(p => p.length === 1));
    pick = out; const kr = await page.evaluate(() => { const k = PE.keepRec; PE.keepRec = false; return k; });
    await page.click('#peExport'); await page.waitForSelector('.modal .pe-name');
    check36('匯出預設檔名', (await page.inputValue('.modal .pe-name')) === 'plan_簽證');
    await page.click('.modal button:has-text("選擇資料夾並匯出")'); await page.waitForSelector('.modal .hd:has-text("匯出完成")', { timeout: 30000 }); await page.click('.modal button:has-text("關閉")');
    check36('匯出成功', fs.existsSync(path.join(out, 'plan_簽證.pdf')));
    await page.evaluate(k => { PE.keepRec = k; }, kr);
    // 非 A1 頁：提醒後可跳過
    await reset();
    await page.click('#peQuickSign'); await page.waitForSelector('.modal input[name=peSignWho]');
    await sign('圖審', 'mix.pdf');
    await page.waitForSelector('.modal .hd:has-text("不是 A1")');
    check36('非 A1 頁有提醒', (await page.textContent('.modal .bd')).includes('第 2 頁'));
    await page.click('.modal button:has-text("跳過這些頁")'); await sleep(500);
    check36('跳過非 A1 頁', await page.evaluate(() => PE.pages[0].anns.length === 1 && PE.pages[1].anns.length === 0));
    await reset();
  }

  // 6. 安全：沒有通行碼或網址不對都拒絕
  const noTok = await fetch(`${base}api/info`).then(r => r.status);
  const badHost = await new Promise(res => http.get({ host: '127.0.0.1', port: PORT, path: '/api/ping', headers: { Host: 'evil.example:' + PORT } }, r => res(r.statusCode)));
  check('沒有通行碼被拒絕', noTok === 403);
  check('外部網址被拒絕', badHost === 403);

  // 7. 套用更新
  await sleep(1800);
  await page.click('#updBar button:has-text("立即更新")'); await sleep(300);
  await page.click('.modal .btn.primary:has-text("開始更新")');
  await page.waitForLoadState('load'); await sleep(2000);
  check('更新後顯示 v' + NEXT, (await page.textContent('#appVer')) === 'v' + NEXT);
  check('更新後不再提示', !(await page.isVisible('#updBar')));
  check('新版存到快取', fs.existsSync(path.join(W, 'home', 'cache', 'app.html')));

  // 8. 重開程式：沿用已下載的新版
  srv.kill('SIGINT'); await sleep(500); srv = start(); await sleep(800);
  await page.goto(base); await sleep(1500);
  check('重開後仍是新版且自動進入', (await page.textContent('#appVer')) === 'v' + NEXT && await page.isVisible('#layout'));

  // 9. 一次只能開一個
  const second = spawn(BIN, [], { env }); let out2 = '';
  second.stdout.on('data', d => out2 += d); await sleep(1500);
  check('重複開啟會提示已開啟', out2.includes('程式已經開著了'), out2.trim());

  check('沒有畫面錯誤', errs.length === 0, errs.join(' / '));
  await browser.close(); srv.kill('SIGINT'); upd.close();
  console.log(`RESULT ${results.filter(Boolean).length}/${results.length}`);
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch(e => { console.error('FATAL', e); process.exit(2); });
