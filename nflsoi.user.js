// ==UserScript==
// @name         NFLSOJ Toolbox
// @namespace    http://nflsoi.cc/
// @version      3.1.2
// @description  NFLSOJ 综合工具：题面/代码/题解复制、切题栏、题号缓存、ZIP 下载、榜单增强、视频下载、自动错题本及功能设置
// @match        *://nflsoi.cc:20035/*
// @grant        GM_setClipboard
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  // ── Debug ─────────────────────────────────────────────────────────────────
  const DEBUG = false;
  function log(...args) {
    if (DEBUG) console.log('[NFLSOJ-Copy]', ...args);
  }

  // ── Utilities ──────────────────────────────────────────────────────────────
  const ZW_RE = /[​-‍﻿]/g;
  function san(text) {
    if (!text) return '';
    return text.replace(ZW_RE, '').replace(/ /g, ' ');
  }

  function ready(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn);
    else fn();
  }

  const SCRIPT_FEATURES = [
    { key: 'copyProblem', label: '题面 Copy MD', selector: '.nflsoj-cp-problem' },
    { key: 'copyDescription', label: '比赛描述 Copy MD', selector: '.nflsoj-cp-description' },
    { key: 'copyDiscussion', label: '题解 / 讨论 Copy MD', selector: '.nflsoj-cp-discussion' },
    { key: 'copyCode', label: '提交代码 Copy Code', selector: '.nflsoj-cp-code' },
    { key: 'copyStatistics', label: '统计页 Copy Code', selector: '.nflsoj-cp-stats' },
    { key: 'copyBestCode', label: '统计页 Copy Best Code', selector: '.nflsoj-cp-best' },
    { key: 'problemSwitcher', label: '左侧切题栏' },
    { key: 'copyKnowledge', label: '复制知识点', selector: '.nflsoj-cp-knowledge' },
    { key: 'contestArchive', label: '下载比赛压缩包', selector: '.nflsoj-cp-zip' },
    { key: 'problemIds', label: '显示题目编号', selector: '[data-nflsoj-problem-id], .nflsoj-problem-title-id' },
    { key: 'ranklistProfiles', label: '榜单资料与高亮' },
    { key: 'wrongbook', label: '自动错题本' },
    { key: 'videoDownload', label: '下载视频', selector: '.nflsoj-video-download' },
  ];
  const scriptPreferences = Object.fromEntries(SCRIPT_FEATURES.map(({ key }) => [key, true]));
  scriptPreferences.enabled = true;
  scriptPreferences.switcherCollapsed = false;
  let preferencesLoaded = false;
  let preferenceWrites = Promise.resolve();
  let preferenceStorageMessage = '';

  function isFeatureEnabled(key) {
    return scriptPreferences.enabled && scriptPreferences[key];
  }

  function syncSettingsControls() {
    const dialog = document.getElementById('nflsoj-settings');
    if (!dialog) return;
    dialog.querySelectorAll('button[data-preference]').forEach(toggle => {
      const key = toggle.dataset.preference;
      const disabled = key !== 'enabled' && !scriptPreferences.enabled;
      toggle.setAttribute('aria-checked', String(scriptPreferences[key]));
      toggle.disabled = disabled;
      toggle.closest('.nflsoj-setting-row').classList.toggle('nflsoj-setting-disabled', disabled);
    });
    const state = dialog.querySelector('#nflsoj-settings-master-state');
    if (state) state.textContent = scriptPreferences.enabled ? '开' : '关';
  }

  async function loadScriptPreferences() {
    try {
      const record = await accessContestNavigationStore('readonly', store => store.get('preferences'), 'settings');
      for (const key of Object.keys(scriptPreferences)) {
        if (typeof record?.[key] === 'boolean') scriptPreferences[key] = record[key];
      }
    } catch (error) {
      log('settings read failed:', error);
      preferenceStorageMessage = '无法读取本地设置，当前使用默认设置。';
    } finally {
      preferencesLoaded = true;
    }
  }

  function updatePreferenceStorageMessage(message) {
    preferenceStorageMessage = message;
    const status = document.querySelector('#nflsoj-settings-status');
    if (status) {
      if (status.textContent !== message) status.textContent = message;
      status.hidden = !message;
    }
  }

  function setScriptPreference(key, value) {
    if (!Object.hasOwn(scriptPreferences, key) || typeof value !== 'boolean') return;
    scriptPreferences[key] = value;
    syncSettingsControls();
    const record = { key: 'preferences', ...scriptPreferences };
    // Serialize writes so rapid toggles cannot restore an older preference.
    preferenceWrites = preferenceWrites.catch(() => {}).then(() =>
      accessContestNavigationStore('readwrite', store => store.put(record), 'settings'))
      .then(() => updatePreferenceStorageMessage(''))
      .catch(error => {
        log('settings save failed:', error);
        updatePreferenceStorageMessage('设置未能保存，刷新后可能恢复。');
      });
    enhanceCurrentPage();
  }

  function ensureSettingsStyle() {
    if (document.getElementById('nflsoj-settings-style')) return;
    const style = document.createElement('style');
    style.id = 'nflsoj-settings-style';
    style.textContent = `
      .ui.menu .nflsoj-settings-button { cursor: pointer; }
      #nflsoj-settings {
        position: fixed; inset: 0; margin: auto; padding: 0;
        box-sizing: border-box; width: 390px; max-width: calc(100vw - 32px);
        max-height: calc(100vh - 40px); max-height: calc(100dvh - 40px);
        overflow: auto; color: inherit; font: inherit; letter-spacing: 0;
        background: var(--theme-background, #fff);
        border: 1px solid rgba(128,128,128,.35); border-radius: 6px;
        box-shadow: 0 8px 32px rgba(0,0,0,.2);
      }
      #nflsoj-settings::backdrop { background: rgba(0,0,0,.45); }
      #nflsoj-settings .nflsoj-settings-heading {
        display: flex; align-items: center; justify-content: space-between;
        padding: 12px 16px; border-bottom: 1px solid rgba(128,128,128,.2);
      }
      #nflsoj-settings h2 { margin: 0; font-size: 17px; font-weight: 600; }
      #nflsoj-settings .nflsoj-settings-close {
        display: inline-flex; align-items: center; justify-content: center;
        width: 30px; height: 30px; padding: 0; border: 0; border-radius: 4px;
        background: transparent; color: inherit; cursor: pointer;
      }
      #nflsoj-settings .nflsoj-settings-close:hover { background: rgba(128,128,128,.12); }
      #nflsoj-settings .nflsoj-settings-close i { margin: 0; }
      #nflsoj-settings .nflsoj-settings-options { padding: 4px 16px; }
      #nflsoj-settings .nflsoj-setting-row {
        display: flex; align-items: center; justify-content: space-between;
        gap: 16px; min-height: 43px; padding: 8px 0; box-sizing: border-box;
        border-bottom: 1px solid rgba(128,128,128,.15); cursor: pointer;
        font-size: 14px; line-height: 1.4;
      }
      #nflsoj-settings .nflsoj-setting-row:last-child { border-bottom: 0; }
      #nflsoj-settings .nflsoj-setting-master { padding: 14px 0; }
      #nflsoj-settings .nflsoj-setting-master strong { font-weight: 600; }
      #nflsoj-settings .nflsoj-setting-hint {
        display: block; margin-top: 5px; font-size: 12px; opacity: .7; font-weight: 400;
      }
      #nflsoj-settings .nflsoj-setting-disabled { opacity: .5; cursor: default; }
      #nflsoj-settings .nflsoj-setting-switch:disabled { cursor: not-allowed; }
      #nflsoj-settings-master-state { margin-left: 8px; font-size: 12px; font-weight: 400; }
      #nflsoj-settings .nflsoj-setting-switch {
        all: unset; box-sizing: border-box; position: relative;
        display: inline-flex; align-items: center;
        flex: 0 0 36px; width: 36px; height: 20px; margin: 0; padding: 0;
        border: 0; border-radius: 10px; background: #8a8a8a; cursor: pointer;
        visibility: visible; opacity: 1; pointer-events: auto;
      }
      #nflsoj-settings .nflsoj-setting-switch-thumb {
        all: unset; display: block; position: absolute; top: 2px; left: 2px;
        width: 16px; height: 16px; border-radius: 50%; background: #fff;
        pointer-events: none;
      }
      #nflsoj-settings .nflsoj-setting-switch[aria-checked="true"] { background: #2185d0; }
      #nflsoj-settings .nflsoj-setting-switch[aria-checked="true"] .nflsoj-setting-switch-thumb {
        transform: translateX(16px);
      }
      #nflsoj-settings :focus-visible { outline: 2px solid #2185d0; outline-offset: 3px; }
      #nflsoj-settings-status { margin: 0; padding: 10px 16px; font-size: 12px; color: #db2828; }
      .nflsoj-problem-title-id { font-size: .75em; font-weight: 400; opacity: .7; white-space: nowrap; }
    `;
    document.head.appendChild(style);
  }

  function openScriptSettings(trigger) {
    ensureSettingsStyle();
    let dialog = document.getElementById('nflsoj-settings');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'nflsoj-settings';
      dialog.setAttribute('aria-labelledby', 'nflsoj-settings-title');
      const heading = document.createElement('div');
      heading.className = 'nflsoj-settings-heading';
      const title = document.createElement('h2');
      title.id = 'nflsoj-settings-title';
      title.textContent = '脚本设置';
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'nflsoj-settings-close';
      close.title = '关闭';
      close.setAttribute('aria-label', '关闭设置');
      const icon = document.createElement('i');
      icon.className = 'close icon';
      icon.setAttribute('aria-hidden', 'true');
      close.appendChild(icon);
      close.addEventListener('click', () => dialog.close());
      heading.append(title, close);
      const options = document.createElement('div');
      options.className = 'nflsoj-settings-options';
      for (const { key, label } of [{ key: 'enabled', label: '全功能' }, ...SCRIPT_FEATURES]) {
        const row = document.createElement('label');
        row.className = 'nflsoj-setting-row';
        const text = document.createElement('span');
        text.textContent = label;
        if (key === 'enabled') {
          row.classList.add('nflsoj-setting-master');
          const name = document.createElement('strong');
          name.textContent = label;
          const state = document.createElement('span');
          state.id = 'nflsoj-settings-master-state';
          const hint = document.createElement('span');
          hint.className = 'nflsoj-setting-hint';
          hint.textContent = '即时生效；关闭后保留单项配置，再次开启时恢复。';
          text.replaceChildren(name, state, hint);
        }
        // Keep the visible switch independent of the site's checkbox styling.
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'nflsoj-setting-switch';
        toggle.setAttribute('role', 'switch');
        toggle.setAttribute('aria-label', label);
        toggle.dataset.preference = key;
        const thumb = document.createElement('span');
        thumb.className = 'nflsoj-setting-switch-thumb';
        thumb.setAttribute('aria-hidden', 'true');
        toggle.appendChild(thumb);
        toggle.addEventListener('click', () => {
          const enabled = !scriptPreferences[key];
          toggle.setAttribute('aria-checked', String(enabled));
          setScriptPreference(key, enabled);
        });
        row.append(text, toggle);
        options.appendChild(row);
      }
      const status = document.createElement('p');
      status.id = 'nflsoj-settings-status';
      status.setAttribute('role', 'status');
      dialog.append(heading, options, status);
      dialog.addEventListener('click', event => {
        const bounds = dialog.getBoundingClientRect();
        if (event.target === dialog && (event.clientX < bounds.left || event.clientX > bounds.right
            || event.clientY < bounds.top || event.clientY > bounds.bottom)) dialog.close();
      });
      document.body.appendChild(dialog);
    }
    syncSettingsControls();
    updatePreferenceStorageMessage(preferenceStorageMessage);
    if (!dialog.open) {
      dialog.addEventListener('close', () => {
        if (trigger.isConnected) trigger.focus();
      }, { once: true });
      dialog.showModal();
    }
  }

  function insertSettingsButtons() {
    ensureSettingsStyle();
    document.querySelectorAll('.ui.menu a.item[href="/ide"], .ui.menu a.item[href="/ide/"]').forEach(ide => {
      if (ide.nextElementSibling?.classList.contains('nflsoj-settings-button')) return;
      const button = document.createElement('a');
      button.className = 'item nflsoj-settings-button';
      button.setAttribute('role', 'button');
      button.setAttribute('aria-haspopup', 'dialog');
      button.tabIndex = 0;
      button.title = '脚本设置';
      const icon = document.createElement('i');
      icon.className = 'setting icon';
      icon.setAttribute('aria-hidden', 'true');
      button.append(icon, document.createTextNode('设置'));
      button.addEventListener('click', event => {
        event.preventDefault();
        openScriptSettings(button);
      });
      button.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          button.click();
        }
      });
      ide.after(button);
    });
  }

  const ranklistOriginalElements = new Map();
  function rememberRanklistElement(element, content = false) {
    if (!ranklistOriginalElements.has(element)) {
      ranklistOriginalElements.set(element, {
        style: element.getAttribute('style'),
        highlighted: element.classList.contains('nflsoj-highlight-user'),
      });
    }
    const original = ranklistOriginalElements.get(element);
    if (content && !original.children) original.children = Array.from(element.childNodes);
  }

  function restoreRanklist() {
    document.querySelectorAll('[data-nflsoj-profile]').forEach(element => element.remove());
    for (const [element, original] of ranklistOriginalElements) {
      if (!element.isConnected) continue;
      if (original.style === null) element.removeAttribute('style');
      else element.setAttribute('style', original.style);
      element.classList.toggle('nflsoj-highlight-user', original.highlighted);
      if (original.children) element.replaceChildren(...original.children);
      delete element.dataset.nflsojUsername;
      delete element.dataset.nflsojUsernameWidened;
      delete element.dataset.nflsojLayoutWidened;
    }
    ranklistOriginalElements.clear();
  }

  // ── Contest ranklist: append profile details and highlight target groups ──

  // 需要像当前用户一样整行高亮的用户名（区分大小写，填写原始用户名，不填昵称）。
  const RANKLIST_HIGHLIGHT_USERS = new Set([
    'Michael_Cui',
  ]);

  function parseRanklistProfiles(rawTsv) {
    const profiles = new Map();

    rawTsv.split(/\r?\n/).forEach(rawLine => {
      const line = rawLine.replace(/\r$/, '');
      if (!line.trim() || line.trimStart().startsWith('#')) return;

      const columns = line.split('\t');
      if (columns.length < 2) return;

      const [
        rawUsername,
        rawNickname,
        rawGrade = '',
        rawProvince = '',
        ...rawSchool
      ] = columns;
      const username = rawUsername.trim();
      const nickname = rawNickname.trim();
      if (!username || !nickname) return;

      profiles.set(username, {
        nickname,
        grade: rawGrade.trim(),
        province: rawProvince.trim(),
        school: rawSchool.join('\t').trim(),
      });
    });
    return profiles;
  }

  // 更新名单时，只替换下面 BEGIN/END 两行之间的内容，标记和反引号不要删除。
  // 每行依次为：用户名、昵称、年级、省份、学校；列之间是 Tab，可直接从表格粘贴。
  const RANKLIST_PROFILE_TSV = String.raw`
# ===== BEGIN RANKLIST_PROFILE_TSV =====
20190501	顾皓涵			
18752194332（刘宇轩）	刘宇轩			
090206qianzhen	钱震	1	江苏	南外
123456wjc	王锦程	1	安徽	
20180203x	陈炜郅	2	江苏	
20221316	刘沐颉	4	江苏	南外
2024guozy	郭哲远	1	江苏	南外
2022liyeran	李烨然	4	江苏	
2024-sng-0103	陈明玮	0	江苏	
2024linyd	林囿达			
2024lisy	李书逸	2	江苏	南外
2024qincx	秦晨曦			
2024xingjing	邢景	1	江苏	南外
2024yangminghao	杨敏淏	2	江苏	南外
2024yehaotian	叶浩添	2	江苏	南外
2024yuzhuo	于卓	2	上海	华二前滩
2025xuejie	薛捷	0	江苏	
4C45	刘云屹	3	广东	
58270539	赵钱睿	3	江苏	
Air_Color5	卫贤彬	4	江苏	南外
Allen123456hello	刘雨桐	2	江苏	南外
AnotherDream	齐俊潼	2	山东	
anthony1	张东篱	2	江苏	
ArnoldZhouzyt	周禹彤	1	江苏	南外
Bale77	苏雨宸	-1	江苏	
beef2024	刘若贤	2	江苏	
bianshiyang	边诗阳			
briquette	胡梓晗	1	江苏	
cairuoyu	蔡若愚	4	浙江	
Carey_chen	陈开烨	4	云南	
cbh_bbh	陈柏翰	3	浙江	
cbkxx	姜锦明	2	安徽	
chendaishuo	陈戴朔	2	江苏	
chenjun-1	陈珺	1	江苏	
chenziang	陈子昂	2	上海	华师五附
Coke666zzx	张梓轩			
Crazyouth	王境嘉	4	广东	
cuidr	崔丁睿	2	江苏	南外
cyrel	齐之宇	2	江西	
CZnoob	张恺寅	3	江苏	
Debug618	刘泽辰	2	江西	
Defy_HeavenS	庞浩宇	3	山东	
dingding2012	丁昱飞	1	江苏	南外
dingmz	丁明泽	1	江苏	
dingsy	丁思远	1	山东	
DL24hjc	韩嘉诚	4	辽宁	
duskil	赵天宏	3	江西	
DXzhu2011	朱迪行	1	江苏	
Eli2010	曾孝贤			
Emily314	沈佳琦	2	江苏	南外
fcx123	付晨熙	2	山东	
felix	王薪淳	2	江苏	南外
fight_against	马靖淳	0?	浙江	
flint	傅晨洋	2	浙江	
FlyHappily	王烨乾	1	天津	
fuhl	付浩岚	0?		
gaoshenghan	高胜寒	2	北京	
Groyhj	龚裕杰	2	江西	
gtz	王圣皓	4	山东	
gumingbo	古明博	2	安徽	
guo_mj	郭珉嘉	1	浙江	
Gyf117	高一凡	2	山东	
harvey	魏致远	1	江苏	南外
hcy	何晨翼	1	浙江	
hfxc	汤博文	3	江苏	
hjcz_huls	胡琳帅	1	浙江	
hongxiang	洪翔	2	云南	
huangxy	黄鑫酉	1	江苏	南外
huangyihe	黄奕赫	3	江西	
humblehackerwyx	王懿轩	4	上海	
husihan	胡思涵	3	江苏	
huyao	胡耀	2	浙江	
j2k183	贾子辰	2	江苏	南外
Jay	徐计辰	1	上海	交附杨浦
jianghao	江昊	3	广东	
jiezecheng	揭泽成	3	江西	
jimmy0313	武铭轩	1	山东	
Jin_Yichen	金逸臣	2	浙江	
Kevin88	陈奕涵	2	江苏	
Kingsley_qu	瞿睦朔	1	江苏	南外淮安
LaoXu666	徐翌翔	1	安徽	
lcfollower	楼璨	2	浙江	
leemuchen	李牧宸	1	江苏	南外
legend_ocelot	张富林	3	江西	
leo2012	陈禹泽	2	江苏	南外
letianJOE	乐天	2	福建	
liluhexuan	李路和轩	2	山东	
lingrui	凌睿	4	浙江	
linzhangyao	林张尧	4	云南	
linziqian2011a	林子谦	2	江苏	南外
littletree	周陈翰	1	上海	市北理
liuximu	刘溪木	-1	湖北	
liuzhengxi	刘政希	2	福建	
lmn985	陆敬泽	1	江苏	
longling	龙玲老师			
longhaoyuan	龙浩元	1	江苏	南外
lrc1122	李瑞辰	3	江西	
Lucas2011	卢炫宇	2	江苏	南外
luhanyou	卢翰佑	1	江苏	南外
lxy_qwq	李鑫洋	2	江西	
lyx919	刘彦旭	1	湖北	
LYZ2010	陆禹喆	3	江苏	南外
lzj	梁智杰	2	江苏	
lzy0517	李孜远	2	浙江	
maoben	毛奔	2	云南	
maohonghao	毛洪昊	2	江苏	南外
Mark_Pei	裴铭辉	2	江苏	南外淮安
Memory__	蔡欣冉	4	江西	
Meng_Xiangyu	孟祥宇	2	山东	
Michael_Cui	崔秣齐	0	上海	华育
Moxuhan	莫徐涵	3	江苏	南外
moyuxiaosheng	薛博文	1	浙江	
mzw2025	茆哲文	0?		
naiyoushengcai	胡思哲	4	浙江	
Nathan	丁东泉	1	江苏	南外
NCEZ001	刘聿讯	2	江西	
NCEZ002	万泽鑫	1	江西	
NCEZ003	邓觐恒	2	江西	
NCEZ004	余辛江	2	江西	
NCEZ005	游子墨	1	江西	
NCEZ006	彭丞恩	2	江西	
NCEZ007	杜嘉洧	1	江西	
NCEZ008	毛鸿晟	2	江西	
NCEZ009	郭子兴	1	江西	
NCEZ010	熊筱天	2	江西	
NCEZ011	曾添翼	1	江西	
NeilX	薛力宁	2	江苏	南外
neurosocute	张恒源	2	山东	
newbee	卢宇航	0?		
Nielos	翁梓瑜	3	上海	世外
Nocternel	蒋帛成	2	上海	星河湾
not_exist	叶嘉睿	3	浙江	
Panzx	潘子熙	1	湖北	
qianwenyu	钱文羽	1	上海	华二前滩
qinglin_zcr	朱宸锐	3	安徽	
QJQ	覃俊乔	1	江苏	南外
qsy_	邱晟宇	4	江西	
QuPengYe	曲芃野	3	辽宁	
Rabbit_White	王津博	1	江苏	南外
RainMountain	庄雪喆	4	安徽	
RAZX003	教师3			
reatune	徐哲睿	3	云南	
RichardChen	陈冠宇	0	江苏	
RonL	李让	1	江苏	南外
sam0714	叶子铭	2	辽宁	
sanhai	周瑾樾	1	湖北	
Sasuke	方柏仲	0?		
Sirus_Black	王昊宸	1	江苏	南外
SHLS003	王悦冉	2	上海	娄山
sjcpy	陈沛尧	2	江苏	
sky20111104	宋博阳	2	江苏	南外
Snoozing_QwQ	吴尚衡	2	江西	
suheming2010	苏鹤鸣	3	广东	
Suxianwang	王苏显	1	北京	
sxyTicoh	盛鑫懿	0?	湖北	
tamsee	金灿冉	3	浙江	
tanghaoran	汤皓然	1	上海	华二前滩
Taraxacum	张泽涛	3	浙江	
Temp-goat	张帆	4	安徽	
tengyanxiang	滕彦翔	2	江苏	
ThomasLee	李牧宸	1	江苏	南外
tiangeyuan2025	田舸源	1	湖北	
tth2025	唐桐昊	4	安徽	
tuwenshuo	涂文烁			
UKE_Piu	张祖豪			
wanghx1	王浩轩			
wanghx1（王浩轩）	王浩轩			
WangLigen1433	王礼根	2	浙江	
wangqianmo	王阡陌	1	北京	
wangrunyang	王润阳	1	江苏	南外
Wangshuotong	王硕同	3	江苏	南外
wangtianyi	王添亿	2	江苏	
wangzhou	王骤	3	云南	
wangzuozuo	王左左	1	江苏	
Warrior	谢伟熙	2	江苏	
wcyxfx	王晨懿	3	河南	
weicx	魏宸熙	2	江苏	
wenpeijun	温培珺	1	江苏	
Whming	王鸿铭			
whr24syy119	王浩然			
Wilbur	杨清和	-1	江苏	
williamY	杨楚琰	2	四川	
Winter_LoL_	张泰来	2	浙江	
wlzx2601	杨轶博	3	浙江	
wlzx2618	茅煜祺	3	浙江	
wolf	王誉涵	-1	江苏	
xujinxuan	徐锦轩	1	湖南	
Wurunheng	吴润珩	3	江苏	
wuyixuan	吴懿萱	-1	江苏	
Wuzhuoen	吴卓恩	1	江苏	南外
wyz21	王彦哲	1	江苏	南外
wzm333	魏子墨	0?	安徽	
WZwangchongming	王崇铭	4	浙江	
xiaoheizhu6005	包文韬	0	河北	
xie_GF	李子洋	4	内蒙古	
xietianbo	谢天博	1	江苏	南外
xieyuze2	解雨泽	3	江苏	南外
xxh2012	徐新航	1	安徽	
xxxyz	徐杨铮	2	浙江	
xyslqy	孙志严	3	上海	娄山
XZC111	谢泽诚	2	江苏	
XZ_EA	修卓	0?		
xzm2011	徐梓萌	2	江苏	
yangmofei	杨墨非	1	云南	
yangyeshuo	杨烨烁	0?		
yanziqin	颜子钦	4	浙江	
yanzixiang	晏子翔	3	江苏	南外
yhr	姚淏然	1	湖北	
Ymt2014	姚墨同	0	江苏	
Yuanzhen	元镇	0?		
yujingxi	禹景兮	1	江苏	南外
yunjianwangzihan	王文涵	1	山东	
YuuuMZ	王文涵	1	山东	
yuxuan1chen	陈宇轩	2	福建	
yuyc	余宇辰	0?		
yxh2024	闫轩赫	1	江苏	南外
yzhzcl	颜子皓	1	浙江	
ZBAJ001	刘明赫	4	山东	
ZBAJ002	王柏涵	4	山东	
ZBAJ003	张郅程	4	山东	
ZBAJ004	杨涵予	4	山东	
ZBAJ005	常羽凡	3	山东	
ZBAJ006	崔赵轩	4	山东	
ZBAJ007	肖英川	4	山东	
ZBAJ009	高天一	4	山东	
zenghaoran	曾浩然	2	江西	
zeyuanliu	刘泽远	2	江苏	南外
zhanghengtu	张恒图	3	江苏	
zhangjianhe	张健禾	3	江苏	南外
zhangjiazhi007	张家治	2	广东	
zhangjq	段钧骞	1	江苏	南外
zhangsy	张嵩阳	4	广东	
zhangtianyu	张添寓	3	江苏	
zhangyuhaoaa	张宇浩	2		
Zhangyunhuan	张云奂	1	江苏	南外
Zhao114	赵一阳			
zhengyi0402	郑意	0	江苏	
zhongjunwei	仲钧维	3	江苏	南外
zhoumingyu	周明禹	4	浙江	
zhouzhicheng2012	周致丞	2	浙江	
zhuangzeyu	庄泽宇	4	江苏	
zhujunlin	朱峻林	2	江苏	南外
zhuyc	朱禹丞	2	浙江	
yuchang_zhu	朱禹畅	2	江苏	南外
zhuyunxun	朱沄勋	1	江苏	南外
zhz111	邹鸿哲	4	江西	
zjhekc	何凯宸	0?		
zjoi2026	袁荣乐	0?		
zjxuannh	宣楠辉	1	浙江	
zjyuanlai	袁来	0?		
zms	张曼舒	4	江西	
Zskioaert1106	胡允泽	3	北京	
zxg22222	张啸歌	4	江西	
Zyc_zhouyuchen	周语辰	4	浙江	
zzc0701	赵梓辰	1	江苏	
zzchenjunxuan	陈俊炫	1	浙江	
# ===== END RANKLIST_PROFILE_TSV =====
  `;

  const RANKLIST_PROFILES = parseRanklistProfiles(RANKLIST_PROFILE_TSV);

  const RANKLIST_GRADE_NAMES = new Map([
    ['-1', '预初'],
    ['0', '初一'],
    ['1', '初二'],
    ['2', '初三'],
    ['3', '高一'],
    ['4', '高二'],
    ['5', '高三'],
  ]);

  function ranklistGradeName(rawGrade) {
    if (!rawGrade) return '';
    const match = rawGrade.trim().match(/^(-?\d+)(\?)?$/);
    if (!match) return rawGrade;

    const gradeName = RANKLIST_GRADE_NAMES.get(match[1]);
    return gradeName ? `${gradeName}${match[2] || ''}` : rawGrade;
  }

  function shouldHighlightRanklistProfile(profile) {
    if (!profile) return false;

    const grade = profile.grade.replace(/\?$/, '').trim();
    return grade === '-1' || grade === '0' || profile.province === '上海';
  }

  function widenRanklistUsernameCell(cell) {
    if (!cell || cell.dataset.nflsojUsernameWidened === 'true') return;
    rememberRanklistElement(cell);

    const style = getComputedStyle(cell);
    const fontSize = parseFloat(style.fontSize) || 16;
    const extraPerSide = fontSize * 5;
    const paddingLeft = parseFloat(style.paddingLeft) || 0;
    const paddingRight = parseFloat(style.paddingRight) || 0;

    cell.style.paddingLeft = `${paddingLeft + extraPerSide}px`;
    cell.style.paddingRight = `${paddingRight + extraPerSide}px`;
    cell.dataset.nflsojUsernameWidened = 'true';
  }

  function widenRanklistLayout(table) {
    const page = table.closest('.contest-standings-page') || table.parentElement;
    if (page && page.dataset.nflsojLayoutWidened !== 'true') {
      rememberRanklistElement(page);
      page.style.setProperty('width', 'calc(100vw - 32px)', 'important');
      page.style.setProperty('max-width', 'none', 'important');
      page.style.setProperty('margin-left', 'calc(50% - 50vw + 16px)', 'important');
      page.style.setProperty('margin-right', '0', 'important');
      page.style.overflowX = 'auto';
      page.style.paddingBottom = '8px';
      page.style.webkitOverflowScrolling = 'touch';
      page.dataset.nflsojLayoutWidened = 'true';
    }

    if (table.dataset.nflsojLayoutWidened !== 'true') {
      rememberRanklistElement(table);
      table.style.width = 'max-content';
      table.style.minWidth = '100%';
      table.style.tableLayout = 'auto';
      table.dataset.nflsojLayoutWidened = 'true';
    }
  }

  function enhanceRanklist() {
    const table = Array.from(document.querySelectorAll('table')).find(candidate => {
      const headers = candidate.querySelectorAll('thead th');
      return headers.length >= 2 && san(headers[1].textContent).trim() === '用户名';
    });
    if (!table) return;
    if (!document.getElementById('nflsoj-ranklist-highlight-style')) {
      const style = document.createElement('style');
      style.id = 'nflsoj-ranklist-highlight-style';
      // 与网站当前用户行一致；手机端固定的用户名列也使用同一层浅蓝色。
      style.textContent = `
        tr.nflsoj-highlight-user {
          background: rgba(33, 133, 208, .06) !important;
        }
        @media only screen and (max-width: 767px) {
          tr.nflsoj-highlight-user [class*="_userColumn_"] {
            background-color: var(--theme-background) !important;
            background-image: linear-gradient(rgba(33, 133, 208, .06), rgba(33, 133, 208, .06));
          }
        }
      `;
      document.head.appendChild(style);
    }
    widenRanklistLayout(table);

    const headerRow = table.querySelector('thead tr');
    if (!headerRow) return;
    widenRanklistUsernameCell(headerRow.children[1]);

    const extraColumns = [
      { key: 'grade', label: '年级' },
      { key: 'province', label: '省份' },
      { key: 'school', label: '学校' },
    ];
    const firstOriginalHeader = Array.from(headerRow.children)
      .slice(2)
      .find(header => !header.dataset.nflsojProfile) || null;
    extraColumns.forEach(({ key, label }) => {
      let header = headerRow.querySelector(`th[data-nflsoj-profile="${key}"]`);
      if (!header) {
        header = document.createElement('th');
        header.dataset.nflsojProfile = key;
      }
      if (header.textContent !== label) header.textContent = label;
      if (!header.parentElement) headerRow.insertBefore(header, firstOriginalHeader);
    });

    const rows = table.querySelectorAll('tbody > tr');

    rows.forEach(row => {
      const cell = row.children[1];
      if (!cell) return;
      widenRanklistUsernameCell(cell);

      const textTarget = cell.querySelector('a') || cell;
      rememberRanklistElement(textTarget, true);
      rememberRanklistElement(row);
      const username = textTarget.dataset.nflsojUsername
        || san(textTarget.textContent).trim();
      if (!textTarget.dataset.nflsojUsername) {
        textTarget.dataset.nflsojUsername = username;
      }
      row.classList.toggle('nflsoj-highlight-user', RANKLIST_HIGHLIGHT_USERS.has(username));

      const profile = RANKLIST_PROFILES.get(username);
      const nickname = profile?.nickname;
      if (nickname) {
        const displayName = `${username}（${nickname}）`;
        if (textTarget.textContent !== displayName) textTarget.textContent = displayName;
      }

      if (textTarget.style.fontWeight) textTarget.style.fontWeight = '';
      if (shouldHighlightRanklistProfile(profile)) {
        cell.style.setProperty('background-color', '#ffe4e6', 'important');
      } else {
        cell.style.removeProperty('background-color');
      }

      const values = profile
        ? {
            grade: ranklistGradeName(profile.grade),
            province: profile.province,
            school: profile.school,
          }
        : { grade: '', province: '', school: '' };

      const firstOriginalCell = Array.from(row.children)
        .slice(2)
        .find(item => !item.dataset.nflsojProfile) || null;
      extraColumns.forEach(({ key }) => {
        let extraCell = row.querySelector(`td[data-nflsoj-profile="${key}"]`);
        if (!extraCell) {
          extraCell = document.createElement('td');
          extraCell.dataset.nflsojProfile = key;
        }
        if (extraCell.textContent !== values[key]) extraCell.textContent = values[key];
        if (!extraCell.parentElement) row.insertBefore(extraCell, firstOriginalCell);
      });
    });
  }

  // ── New NFLSOJ API ────────────────────────────────────────────────────────
  function getAppToken() {
    for (const key of ['appState', 'session-swr']) {
      try {
        const value = JSON.parse(localStorage.getItem(key) || 'null');
        if (typeof value?.token === 'string' && value.token) return value.token;
      } catch (_) {}
    }
    return '';
  }

  async function apiGet(path, options = {}) {
    if (!scriptPreferences.enabled) throw new Error('脚本功能已关闭');
    const token = getAppToken();
    const headers = token
      ? { Authorization: token.startsWith('Bearer ') ? token : `Bearer ${token}` }
      : {};
    const response = await fetch(path, { headers, ...options });
    if (!response.ok) {
      const error = new Error(`HTTP ${response.status}: ${path}`);
      error.status = response.status;
      error.retryAfter = response.headers.get('Retry-After');
      throw error;
    }
    return response.json();
  }

  // ── Contest problem IDs ───────────────────────────────────────────────────
  const contestProblemInfoCache = new Map();
  const CONTEST_FAILURE_COOLDOWN = 30 * 60 * 1000;
  const CONTEST_FAILURE_PREFIX = 'nflsoj-contest-info-cooldown:';
  let contestInfoBlockedUntil = 0;

  function readContestFailure(key) {
    try { return Number(localStorage.getItem(CONTEST_FAILURE_PREFIX + key)) || 0; }
    catch (_) { return 0; }
  }

  function writeContestFailure(key, until) {
    try { localStorage.setItem(CONTEST_FAILURE_PREFIX + key, String(until)); }
    catch (_) { /* In-memory failure cache remains active. */ }
  }

  function loadContestProblemInfos(contestId) {
    // Retain both fulfilled and rejected promises for the entire document lifetime.
    // DOM mutations, route changes, and repeated clicks cannot retry a failed request.
    if (contestProblemInfoCache.has(contestId)) return contestProblemInfoCache.get(contestId);
    const blockedUntil = Math.max(contestInfoBlockedUntil, readContestFailure('all'), readContestFailure(contestId));
    if (blockedUntil > Date.now()) {
      const blocked = Promise.reject(new Error('比赛信息请求处于冷却期，请稍后刷新页面'));
      contestProblemInfoCache.set(contestId, blocked);
      return blocked;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    const request = apiGet(
      `/api/contest/getContest?contestId=${contestId}&description=true&problemInfos=true&announcements=true`,
      { signal: controller.signal },
    ).then(data => {
      if (!Array.isArray(data?.problemInfos) || !data.problemInfos.length) throw new Error('比赛题号信息为空或不可用');
      return data.problemInfos;
    }).catch(error => {
      const retry = error.retryAfter;
      const retryAt = retry && /^\d+$/.test(retry) ? Date.now() + Number(retry) * 1000 : Date.parse(retry || '');
      const until = Math.max(Date.now() + CONTEST_FAILURE_COOLDOWN, Number.isFinite(retryAt) ? retryAt : 0);
      writeContestFailure(contestId, until);
      if ([401, 403, 429].includes(error.status)) {
        contestInfoBlockedUntil = until;
        writeContestFailure('all', until);
      }
      throw error;
    }).finally(() => clearTimeout(timer));
    contestProblemInfoCache.set(contestId, request);
    return request;
  }

  // Contest navigation: learn counts only from the rendered contest table.
  const DEFAULT_CONTEST_PROBLEM_COUNT = 7;
  const contestProblemCounts = new Map();
  const contestProblemIds = new Map();
  const contestProblemIdReads = new Map();
  let contestNavigationDbPromise;

  function findContestProblemTable() {
    return Array.from(document.querySelectorAll('table')).find(candidate =>
      Array.from(candidate.querySelectorAll('thead th'))
        .some(header => san(header.textContent).trim() === '题目标题'));
  }

  function openContestNavigationDb() {
    if (!contestNavigationDbPromise) {
      contestNavigationDbPromise = new Promise((resolve, reject) => {
        const request = indexedDB.open('nflsoj-contest-navigation', 3);
        let blocked = false;
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains('contests')) {
            db.createObjectStore('contests', { keyPath: 'contestId' });
          }
          if (!db.objectStoreNames.contains('settings')) {
            db.createObjectStore('settings', { keyPath: 'key' });
          }
          if (!db.objectStoreNames.contains('problemIds')) {
            db.createObjectStore('problemIds', { keyPath: 'contestId' });
          }
          if (!db.objectStoreNames.contains('wrongbook')) {
            db.createObjectStore('wrongbook', { keyPath: 'key' });
          }
        };
        request.onsuccess = () => {
          const db = request.result;
          if (blocked) {
            db.close();
            return;
          }
          db.onversionchange = () => {
            db.close();
            contestNavigationDbPromise = null;
          };
          resolve(db);
        };
        request.onerror = () => reject(request.error);
        request.onblocked = () => {
          blocked = true;
          reject(new Error('Contest navigation database is blocked'));
        };
      });
    }
    return contestNavigationDbPromise;
  }

  async function accessContestNavigationStore(mode, action, storeName = 'contests') {
    const db = await openContestNavigationDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, mode);
      const request = action(transaction.objectStore(storeName));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error || request.error);
      transaction.onabort = () => reject(transaction.error || request.error);
    });
  }

  function rememberContestProblemCount(route) {
    const table = findContestProblemTable();
    if (!table) return;
    const orders = new Set();
    const ids = {};
    table.querySelectorAll('tbody > tr a[href]').forEach(link => {
      const url = new URL(link.href, location.href);
      const match = url.pathname.match(/^\/c\/(\d+)\/p\/(\d+)\/?$/);
      if (url.origin !== location.origin || !match || match[1] !== route.contestId) return;
      const order = Number(match[2]);
      if (Number.isSafeInteger(order) && order > 0) orders.add(order);
      const row = link.closest('tr');
      for (const problemLink of row.querySelectorAll('a[href]')) {
        const problemUrl = new URL(problemLink.href, location.href);
        const problemMatch = problemUrl.pathname.match(/^\/p\/(\d+)\/?$/);
        if (problemUrl.origin === location.origin && problemMatch) {
          ids[order] = problemMatch[1];
          break;
        }
      }
    });
    rememberContestProblemIds(route.contestId, ids);

    const problemCount = orders.size;
    if (!problemCount || contestProblemCounts.get(route.contestId) === problemCount) return;
    // Ignore empty/loading tables and lists with missing problem numbers.
    for (let order = 1; order <= problemCount; order++) {
      if (!orders.has(order)) return;
    }
    contestProblemCounts.set(route.contestId, problemCount);
    accessContestNavigationStore('readwrite', store => store.put({
      contestId: route.contestId,
      problemCount,
    })).catch(error => log('contest problem count save failed:', error));
  }

  function cachedContestProblemCount(contestId) {
    if (!contestProblemCounts.has(contestId)) {
      contestProblemCounts.set(contestId, null);
      accessContestNavigationStore('readonly', store => store.get(contestId))
        .then(record => {
          // A newly rendered contest table takes precedence over an older read.
          if (contestProblemCounts.get(contestId) !== null) return;
          if (!Number.isSafeInteger(record?.problemCount) || record.problemCount < 1) return;
          contestProblemCounts.set(contestId, record.problemCount);
          scheduleEnhancement();
        })
        .catch(error => log('contest problem count read failed:', error));
    }
    return contestProblemCounts.get(contestId) || DEFAULT_CONTEST_PROBLEM_COUNT;
  }

  function validContestProblemIds(ids) {
    return Object.fromEntries(Object.entries(ids || {}).filter(([order, id]) =>
      /^[1-9]\d*$/.test(order) && /^[1-9]\d*$/.test(String(id)))
      .map(([order, id]) => [order, String(id)]));
  }

  function rememberContestProblemIds(contestId, ids) {
    const validIds = validContestProblemIds(ids);
    if (!Object.keys(validIds).length) return;
    const previous = contestProblemIds.get(contestId);
    const merged = { ...previous, ...validIds };
    if (JSON.stringify(previous) === JSON.stringify(merged)) return;
    contestProblemIds.set(contestId, merged);
    scheduleEnhancement();
    accessContestNavigationStore('readwrite', store => store.put({ contestId, ids: merged }), 'problemIds')
      .catch(error => log('contest problem IDs save failed:', error));
  }

  function cachedContestProblemIds(contestId) {
    if (!contestProblemIds.has(contestId)) {
      contestProblemIds.set(contestId, null);
      const read = accessContestNavigationStore('readonly', store => store.get(contestId), 'problemIds')
        .then(record => {
          const current = contestProblemIds.get(contestId) || {};
          contestProblemIds.set(contestId, {...validContestProblemIds(record?.ids), ...current});
          scheduleEnhancement();
        })
        .catch(error => {
          if (contestProblemIds.get(contestId) === null) contestProblemIds.set(contestId, {});
          log('contest problem IDs read failed:', error);
        })
        .finally(() => contestProblemIdReads.delete(contestId));
      contestProblemIdReads.set(contestId, read);
    }
    return contestProblemIds.get(contestId) || {};
  }

  async function readCachedContestProblemIds(contestId) {
    cachedContestProblemIds(contestId);
    await contestProblemIdReads.get(contestId);
    return cachedContestProblemIds(contestId);
  }

  function enhanceContestProblemTitle(route) {
    const existing = document.querySelector('.nflsoj-problem-title-id');
    if (route.type !== 'contestProblem' || !isFeatureEnabled('problemIds')) {
      existing?.remove();
      return;
    }
    const id = cachedContestProblemIds(route.contestId)[route.displayOrder];
    const header = document.querySelector('h1.ui.header');
    if (!id || !header) {
      existing?.remove();
      return;
    }
    let label = header.querySelector('.nflsoj-problem-title-id');
    if (!label) {
      existing?.remove();
      label = document.createElement('span');
      label.className = 'nflsoj-problem-title-id';
      header.appendChild(label);
    }
    const text = ` (${id})`;
    if (label.textContent !== text) label.textContent = text;
  }

  function scrollToActiveContestProblem() {
    const switcher = document.getElementById('nflsoj-problem-switcher');
    const activeLink = switcher?.querySelector('[aria-current="page"]');
    const list = switcher?.querySelector('.nflsoj-switcher-links');
    if (!activeLink || !list || scriptPreferences.switcherCollapsed) return;
    const bounds = list.getBoundingClientRect();
    const activeBounds = activeLink.getBoundingClientRect();
    list.scrollTop += activeBounds.top - bounds.top - (list.clientHeight - activeBounds.height) / 2;
  }

  function enhanceContestProblemSwitcher(route) {
    let switcher = document.getElementById('nflsoj-problem-switcher');
    if (route.type !== 'contestProblem' || !isFeatureEnabled('problemSwitcher')) {
      switcher?.remove();
      document.body.classList.remove('nflsoj-has-problem-switcher');
      document.body.classList.remove('nflsoj-switcher-collapsed');
      return;
    }
    const header = document.querySelector('h1.ui.header');
    if (!header) {
      switcher?.remove();
      document.body.classList.remove('nflsoj-has-problem-switcher');
      document.body.classList.remove('nflsoj-switcher-collapsed');
      return;
    }

    if (!document.getElementById('nflsoj-problem-switcher-style')) {
      const style = document.createElement('style');
      style.id = 'nflsoj-problem-switcher-style';
      style.textContent = `
        #nflsoj-problem-switcher {
          position: fixed;
          z-index: 1000;
          top: 50%;
          left: 8px;
          transform: translateY(-50%);
          display: flex;
          flex-direction: column;
          gap: 4px;
          box-sizing: border-box;
          width: 58px;
          max-height: calc(100vh - 128px);
          padding: 6px;
          margin: 0;
          overflow: hidden;
          scrollbar-width: thin;
          scrollbar-color: rgba(128, 128, 128, .6) transparent;
          overscroll-behavior: contain;
          border: 1px solid rgba(128, 128, 128, .35);
          border-radius: 8px;
          background: var(--theme-background, #fff);
          color: inherit;
        }
        #nflsoj-problem-switcher .nflsoj-switcher-links {
          display: flex; flex-direction: column; gap: 4px; min-height: 0;
          overflow-x: hidden; overflow-y: auto; scrollbar-width: thin;
          scrollbar-color: rgba(128,128,128,.6) transparent; overscroll-behavior: contain;
        }
        #nflsoj-problem-switcher .nflsoj-switcher-toggle {
          display: flex; align-items: center; justify-content: center;
          flex: 0 0 28px; width: 100%; height: 28px; padding: 0;
          border: 0; border-radius: 4px; background: transparent;
          color: inherit; cursor: pointer; font-size: 12px;
        }
        #nflsoj-problem-switcher .nflsoj-switcher-toggle:hover { background: rgba(128,128,128,.15); }
        #nflsoj-problem-switcher .nflsoj-switcher-toggle:focus-visible { outline: 2px solid #2185d0; outline-offset: -2px; }
        #nflsoj-problem-switcher[data-collapsed="true"] { width: 30px; padding: 3px; }
        #nflsoj-problem-switcher[data-collapsed="true"] .nflsoj-switcher-links { display: none; }
        #nflsoj-problem-switcher a {
          display: flex;
          align-items: center;
          justify-content: center;
          flex: 0 0 40px;
          box-sizing: border-box;
          width: 100%;
          height: 40px;
          min-height: 40px;
          padding: 0;
          border-radius: 5px;
          color: inherit;
          font-size: 16px;
          font-weight: 600;
          line-height: 1;
          letter-spacing: 0;
          text-decoration: none;
        }
        #nflsoj-problem-switcher a:hover {
          background: rgba(33, 133, 208, .15);
        }
        #nflsoj-problem-switcher a:focus-visible {
          outline: 2px solid #2185d0;
          outline-offset: -2px;
        }
        #nflsoj-problem-switcher a[aria-current="page"] {
          background: #2185d0;
          color: #fff;
        }
        @media (max-width: 1279px) {
          body.nflsoj-has-problem-switcher {
            box-sizing: border-box;
            padding-left: 72px;
          }
          body.nflsoj-has-problem-switcher.nflsoj-switcher-collapsed { padding-left: 44px; }
        }
      `;
      document.head.appendChild(style);
    }

    if (!switcher) {
      switcher = document.createElement('nav');
      switcher.id = 'nflsoj-problem-switcher';
      switcher.setAttribute('aria-label', '切换比赛题目');
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'nflsoj-switcher-toggle';
      toggle.setAttribute('aria-controls', 'nflsoj-switcher-links');
      toggle.addEventListener('click', () => {
        setScriptPreference('switcherCollapsed', !scriptPreferences.switcherCollapsed);
      });
      const list = document.createElement('div');
      list.id = 'nflsoj-switcher-links';
      list.className = 'nflsoj-switcher-links';
      switcher.append(toggle, list);
    }
    // Keep fixed positioning independent of transformed/scrolling app containers.
    if (switcher.parentElement !== document.body) document.body.appendChild(switcher);
    document.body.classList.add('nflsoj-has-problem-switcher');

    const collapsed = scriptPreferences.switcherCollapsed;
    const collapsedChanged = switcher.dataset.collapsed !== String(collapsed);
    switcher.dataset.collapsed = String(collapsed);
    document.body.classList.toggle('nflsoj-switcher-collapsed', collapsed);
    const toggle = switcher.querySelector('.nflsoj-switcher-toggle');
    const arrow = collapsed ? '▶' : '◀';
    if (toggle.textContent !== arrow) toggle.textContent = arrow;
    toggle.title = collapsed ? '展开切题栏' : '收起切题栏';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.setAttribute('aria-expanded', String(!collapsed));
    const problemCount = cachedContestProblemCount(route.contestId);
    const renderKey = `${route.contestId}:${problemCount}:${route.displayOrder}`;
    if (switcher.dataset.renderKey === renderKey) {
      if (collapsedChanged) scrollToActiveContestProblem();
      return;
    }
    const links = document.createDocumentFragment();
    for (let order = 1; order <= problemCount; order++) {
      const letter = order <= 26 ? String.fromCharCode(64 + order) : String(order);
      const link = document.createElement('a');
      link.href = `/c/${route.contestId}/p/${order}`;
      link.textContent = letter;
      link.title = `切换到 ${letter} 题`;
      link.setAttribute('aria-label', `${letter} 题`);
      if (order === Number(route.displayOrder)) {
        link.setAttribute('aria-current', 'page');
      }
      links.appendChild(link);
    }
    switcher.querySelector('.nflsoj-switcher-links').replaceChildren(links);
    switcher.dataset.renderKey = renderKey;
    scrollToActiveContestProblem();
  }

  // ── Contest template ZIP: entirely local, no extra API requests ────────────
  const CONTEST_CPP_TEMPLATE = '#include <bits/stdc++.h>\n'
    + 'using namespace std;\n'
    + 'int main()\n'
    + '{\n'
    + '    \n'
    + '    return 0;\n'
    + '}';

  // A small self-contained ZIP (method 0: store). No CDN or external library.
  function createContestZip(entries) {
    const encoder = new TextEncoder();
    const localParts = [];
    const centralParts = [];
    const now = new Date();
    const dosDate = ((Math.max(1980, Math.min(2107, now.getFullYear())) - 1980) << 9)
      | ((now.getMonth() + 1) << 5) | now.getDate();
    const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5)
      | (Math.floor(now.getSeconds() / 2));
    let offset = 0;
    let centralSize = 0;

    function checksum(bytes) {
      let crc = 0xffffffff;
      for (const byte of bytes) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit++) {
          crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
        }
      }
      return (crc ^ 0xffffffff) >>> 0;
    }

    if (entries.length > 65535) throw new Error('ZIP 文件数量超限');
    for (const { name, content } of entries) {
      const filename = encoder.encode(name);
      const data = encoder.encode(content);
      if (filename.length > 65535) throw new Error('文件名过长');
      if (data.length > 0xffffffff || offset + data.length > 0xffffffff) {
        throw new Error('ZIP 文件过大');
      }
      const crc = checksum(data);
      const local = new Uint8Array(30 + filename.length);
      const lh = new DataView(local.buffer);
      lh.setUint32(0, 0x04034b50, true);
      lh.setUint16(4, 20, true);
      lh.setUint16(6, 0x0800, true); // UTF-8 filenames
      lh.setUint16(8, 0, true); // STORE (no compression)
      lh.setUint16(10, dosTime, true);
      lh.setUint16(12, dosDate, true);
      lh.setUint32(14, crc, true);
      lh.setUint32(18, data.length, true);
      lh.setUint32(22, data.length, true);
      lh.setUint16(26, filename.length, true);
      lh.setUint16(28, 0, true);
      local.set(filename, 30);

      const central = new Uint8Array(46 + filename.length);
      const ch = new DataView(central.buffer);
      ch.setUint32(0, 0x02014b50, true);
      ch.setUint16(4, 20, true);
      ch.setUint16(6, 20, true);
      ch.setUint16(8, 0x0800, true);
      ch.setUint16(10, 0, true);
      ch.setUint16(12, dosTime, true);
      ch.setUint16(14, dosDate, true);
      ch.setUint32(16, crc, true);
      ch.setUint32(20, data.length, true);
      ch.setUint32(24, data.length, true);
      ch.setUint16(28, filename.length, true);
      ch.setUint32(42, offset, true);
      central.set(filename, 46);

      localParts.push(local, data);
      centralParts.push(central);
      offset += local.length + data.length;
      centralSize += central.length;
    }
    if (offset + centralSize > 0xffffffff) throw new Error('ZIP 文件过大');
    const eocd = new Uint8Array(22);
    const end = new DataView(eocd.buffer);
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, entries.length, true);
    end.setUint16(10, entries.length, true);
    end.setUint32(12, centralSize, true);
    end.setUint32(16, offset, true);
    return new Blob([...localParts, ...centralParts, eocd], { type: 'application/zip' });
  }

  function contestArchiveProblems(table, contestId) {
    const result = [];
    const seen = new Set();
    for (const row of table.querySelectorAll('tbody > tr')) {
      const match = Array.from(row.querySelectorAll('a[href]'))
        .map(link => new URL(link.href, location.href).pathname
          .match(/^\/c\/(\d+)\/p\/(\d+)\/?$/))
        .find(parts => parts && parts[1] === String(contestId));
      if (!match) continue;
      const number = Number(match[2]);
      const id = cachedContestProblemIds(contestId)[String(number)]
        || san(row.querySelector('td[data-nflsoj-problem-id] a')?.textContent).trim();
      if (!Number.isSafeInteger(number) || number < 1 || !/^\d+$/.test(id)) {
        throw new Error('部分题号尚未加载，请稍后重试');
      }
      const letter = number <= 26 ? String.fromCharCode(64 + number) : String(number);
      if (seen.has(letter)) continue;
      seen.add(letter);
      result.push({ letter, id, number });
    }
    return result.sort((left, right) => left.number - right.number);
  }

  function insertContestArchiveButton(route, table) {
    if (!isFeatureEnabled('contestArchive')
        || !Object.keys(cachedContestProblemIds(route.contestId)).length) return;
    const controls = Array.from(document.querySelectorAll('a,button'));
    const submissionButton = controls.find(element =>
      san(element.textContent).replace(/\s+/g, '') === '提交记录'
      && !element.closest('table')
      && !element.classList.contains('nflsoj-cp-zip'));
    if (!submissionButton) return;
    const existing = document.querySelector('.nflsoj-cp-zip');
    if (existing?.dataset.contestId === String(route.contestId)) return;
    if (existing) existing.remove();

    if (!document.getElementById('nflsoj-cp-zip-style')) {
      const style = document.createElement('style');
      style.id = 'nflsoj-cp-zip-style';
      style.textContent = `
        .nflsoj-cp-zip {
          box-sizing: border-box !important;
          display: inline-flex !important;
          align-items: center !important;
          justify-content: center !important;
          flex: 0 0 auto !important;
          align-self: center !important;
          gap: 7px !important;
          height: 38px !important;
          min-height: 38px !important;
          max-height: 38px !important;
          padding: 0 14px !important;
          margin: 0 auto 0 12px !important;
          border: 0 !important;
          border-radius: 8px !important;
          font-size: 14px !important;
          line-height: 1 !important;
          color: #fff !important;
          font-weight: 600 !important;
          white-space: nowrap !important;
          background: linear-gradient(135deg, #5667ed, #4656c6) !important;
          box-shadow: 0 2px 8px rgba(70, 86, 198, .18) !important;
          cursor: pointer;
          vertical-align: middle;
          transition: transform .15s ease, box-shadow .15s ease, filter .15s ease;
        }
        .nflsoj-cp-zip:hover:not(:disabled) {
          filter: brightness(1.08);
          box-shadow: 0 4px 12px rgba(70, 86, 198, .27) !important;
          transform: translateY(-1px);
        }
        .nflsoj-cp-zip:disabled { opacity: .72; cursor: wait; }
        .nflsoj-cp-zip i.icon {
          font-size: 14px !important;
          line-height: 1 !important;
          margin: 0 !important;
        }
      `;
      document.head.appendChild(style);
    }

    const button = document.createElement('button');
    button.type = 'button';
    // Do not add the Semantic UI 'ui button' class: its inherited padding and
    // group selectors can enlarge the existing 排行榜 / 提交记录 controls.
    button.className = 'nflsoj-cp nflsoj-cp-zip';
    // Inline sizing is resilient to the site's CSS and CSP-injected style rules.
    button.style.cssText = [
      'box-sizing:border-box !important',
      'display:inline-flex !important',
      'align-items:center !important',
      'justify-content:center !important',
      'flex:0 0 auto !important',
      'align-self:center !important',
      'gap:7px !important',
      'height:38px !important',
      'min-height:38px !important',
      'max-height:38px !important',
      'margin:0 auto 0 12px !important',
      'padding:0 14px !important',
      'border:0 !important',
      'border-radius:8px !important',
      'font-size:14px !important',
      'line-height:1 !important',
      'font-weight:600 !important',
      'color:#fff !important',
      'white-space:nowrap !important',
      'background:linear-gradient(135deg,#5667ed,#4656c6) !important',
      'box-shadow:0 2px 8px rgba(70,86,198,.18) !important',
      'vertical-align:middle !important',
      'cursor:pointer',
    ].join(';');
    button.dataset.contestId = String(route.contestId);
    button.title = '下载本场比赛的 C++ 模板和空白 Markdown；无需逐题请求';
    const icon = document.createElement('i');
    icon.className = 'download icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.style.cssText = 'font-size:14px !important;line-height:1 !important;margin:0 !important';
    const label = document.createElement('span');
    label.textContent = '下载压缩包';
    button.append(icon, label);
    // The first two controls form a Semantic UI button group. Adding a third
    // child breaks its last-child rounded corners and makes all buttons stretch.
    // Place the new control AFTER the whole group, not inside it.
    // Its auto right margin keeps it beside the group on space-between toolbars.
    const originalGroup = submissionButton.closest('.ui.buttons');
    const anchor = originalGroup || submissionButton;
    anchor.insertAdjacentElement('afterend', button);

    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      if (button.disabled) return;
      button.disabled = true;
      label.textContent = '正在生成…';
      try {
        if (currentRoute().contestId !== route.contestId) {
          throw new Error('比赛页面已切换，请刷新后重试');
        }
        const problems = contestArchiveProblems(table, route.contestId);
        if (!problems.length) throw new Error('没有找到题目，请稍后重试');
        const files = problems.flatMap(({ letter, id }) => [
          { name: `${letter}-N${id}.cpp`, content: CONTEST_CPP_TEMPLATE },
          { name: `${letter}-N${id}.md`, content: '' },
        ]);
        const blob = createContestZip(files);
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `NFLSOJ_比赛${route.contestId}_代码模板.zip`;
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        label.textContent = `已生成 ${problems.length} 题`;
      } catch (error) {
        log('contest ZIP failed:', error);
        label.textContent = '下载失败';
        button.title = String(error.message || error);
      } finally {
        setTimeout(() => {
          button.disabled = false;
          label.textContent = '下载压缩包';
        }, 1800);
      }
    });
  }

  async function enhanceContestProblemList(route) {
    const table = findContestProblemTable();
    if (!table || table.dataset.nflsojProblemIdsLoading === 'true') return;
    table.dataset.nflsojProblemIdsLoading = 'true';

    try {
      const orders = new Set();
      for (const link of table.querySelectorAll('tbody > tr a[href]')) {
        const url = new URL(link.href, location.href);
        const match = url.pathname.match(/^\/c\/(\d+)\/p\/(\d+)\/?$/);
        if (url.origin === location.origin && match && match[1] === route.contestId) orders.add(match[2]);
      }
      if (!orders.size) return;
      let ids = await readCachedContestProblemIds(route.contestId);
      const isCurrent = () => (isFeatureEnabled('problemIds') || isFeatureEnabled('contestArchive') || isFeatureEnabled('wrongbook')) && table.isConnected && currentRoute().type === 'contest' && currentRoute().contestId === route.contestId;
      if (!isCurrent()) return;
      if ([...orders].some(order => !ids[order])) {
        // One shared contest metadata lookup, only if the existing ID cache is incomplete.
        // This API is never used to determine a score or acceptance status.
        try {
          const infos = await loadContestProblemInfos(route.contestId);
          rememberContestProblemIds(route.contestId, Object.fromEntries(infos.map(info => [String(info.displayOrder), info.meta?.id])));
        } catch (error) { log('contest metadata unavailable (no automatic retry):', error); }
        ids = cachedContestProblemIds(route.contestId);
      }
      if (!isCurrent()) return;
      const problemIdByOrder = new Map(Object.entries(ids));
      insertContestArchiveButton(route, table);
      if (!isFeatureEnabled('problemIds') || !Object.keys(ids).length) return;

      const headerRow = table.querySelector('thead tr');
      const titleHeader = Array.from(headerRow?.children || [])
        .find(header => san(header.textContent).trim() === '题目标题');
      if (!headerRow || !titleHeader) return;

      let idHeader = headerRow.querySelector('th[data-nflsoj-problem-id]');
      if (!idHeader) {
        idHeader = document.createElement('th');
        idHeader.dataset.nflsojProblemId = 'true';
        idHeader.className = 'center aligned one wide';
        idHeader.textContent = '题目ID';
        headerRow.insertBefore(idHeader, titleHeader);
      }

      table.querySelectorAll('tbody > tr').forEach(row => {
        const contestProblemLink = Array.from(row.querySelectorAll('a[href]')).find(link => {
          const pathname = new URL(link.href, location.href).pathname;
          return pathname.startsWith(`/c/${route.contestId}/p/`);
        });
        if (!contestProblemLink) return;

        const pathname = new URL(contestProblemLink.href, location.href).pathname;
        const match = pathname.match(/^\/c\/\d+\/p\/(\d+)\/?$/);
        const problemId = match && problemIdByOrder.get(match[1]);
        if (problemId == null) return;

        const titleCell = contestProblemLink.closest('td');
        if (!titleCell) return;
        let idCell = row.querySelector('td[data-nflsoj-problem-id]');
        if (!idCell) {
          idCell = document.createElement('td');
          idCell.dataset.nflsojProblemId = 'true';
          idCell.className = 'center aligned';
          row.insertBefore(idCell, titleCell);
        }

        let idLink = idCell.querySelector('a');
        if (!idLink) {
          idLink = document.createElement('a');
          idCell.appendChild(idLink);
        }
        const href = `/p/${problemId}`;
        if (idLink.getAttribute('href') !== href) idLink.href = href;
        if (idLink.textContent !== String(problemId)) idLink.textContent = String(problemId);
      });
    } catch (error) {
      log('contest problem IDs failed:', error);
    } finally {
      delete table.dataset.nflsojProblemIdsLoading;
    }
  }

  // ── Buttons / clipboard ───────────────────────────────────────────────────
  function makeButton(className, text, tagName = 'button') {
    const button = document.createElement(tagName);
    button.className = `${className} nflsoj-cp`;
    button.textContent = text;
    button.dataset.nflsojIdleText = text;
    if (tagName === 'button') button.type = 'button';
    else {
      button.role = 'button';
      button.tabIndex = 0;
    }
    return button;
  }

  function finishButton(button, text) {
    button.textContent = text;
    setTimeout(() => {
      if (button.dataset.nflsojIdleHtml) {
        button.innerHTML = button.dataset.nflsojIdleHtml;
      } else {
        button.textContent = button.dataset.nflsojIdleText || 'Copy';
      }
      button.style.pointerEvents = '';
      delete button.dataset.nflsojBusy;
    }, 1400);
  }

  async function copyWithFeedback(button, producer) {
    if (button.dataset.nflsojBusy === 'true') return;
    button.dataset.nflsojBusy = 'true';
    button.style.pointerEvents = 'none';
    button.textContent = 'Loading…';

    try {
      const text = await producer();
      if (!text?.trim()) {
        finishButton(button, 'Empty!');
        return;
      }
      const ok = await clip(text);
      finishButton(button, ok ? 'Copied!' : 'Failed');
    } catch (error) {
      log('copy failed:', error);
      finishButton(button, 'Error!');
    }
  }

  async function clip(text) {
    if (!scriptPreferences.enabled) return false;
    if (typeof GM_setClipboard === 'function') {
      await Promise.resolve(GM_setClipboard(text, 'text'));
      return true;
    }
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {}
    }

    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.cssText = 'position:fixed;opacity:0;top:0;left:0;pointer-events:none';
    document.body.appendChild(textarea);
    textarea.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) {}
    textarea.remove();
    return ok;
  }

  // ── DOM-to-Markdown fallback ──────────────────────────────────────────────
  function inlineMarkdown(node) {
    if (node.nodeType === Node.TEXT_NODE) return san(node.textContent);
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const element = node;
    const tag = element.tagName.toLowerCase();
    if (element.classList.contains('nflsoj-cp')) return '';
    if (['button', 'script', 'style', 'noscript', 'textarea', 'input'].includes(tag)) return '';

    if (tag === 'mjx-container') {
      const latex = element.getAttribute('title') || element.querySelector('.copy')?.textContent || '';
      return latex ? `$${latex}$` : '';
    }
    if (tag === 'br') return '\n';
    if (tag === 'code') return `\`${san(element.textContent)}\``;
    if (tag === 'strong' || tag === 'b') return `**${inlineChildren(element)}**`;
    if (tag === 'em' || tag === 'i') return `*${inlineChildren(element)}*`;
    if (tag === 'sup') return `^{${inlineChildren(element)}}`;
    if (tag === 'sub') return `_{${inlineChildren(element)}}`;
    if (tag === 'img') {
      const src = element.getAttribute('src') || '';
      return src ? `![${element.getAttribute('alt') || ''}](${src})` : '';
    }
    if (tag === 'a') {
      const label = inlineChildren(element).trim();
      const href = element.getAttribute('href') || '';
      return href && label ? `[${label}](${href})` : label;
    }
    return inlineChildren(element);
  }

  function inlineChildren(element) {
    return Array.from(element.childNodes).map(inlineMarkdown).join('');
  }

  function fencedCode(pre) {
    const code = pre.querySelector('code');
    const languageClass = Array.from(code?.classList || [])
      .find(name => name.startsWith('language-'));
    const language = languageClass ? languageClass.slice('language-'.length) : '';
    const text = san(pre.textContent).replace(/\s+$/, '');
    const fence = text.includes('```') ? '````' : '```';
    return `${fence}${language}\n${text}\n${fence}`;
  }

  function listMarkdown(list, ordered, depth = 0) {
    return Array.from(list.children)
      .filter(item => item.tagName?.toLowerCase() === 'li')
      .map((item, index) => {
        const nested = Array.from(item.children)
          .filter(child => ['ul', 'ol'].includes(child.tagName.toLowerCase()));
        const nestedSet = new Set(nested);
        const label = Array.from(item.childNodes)
          .filter(child => !nestedSet.has(child))
          .map(inlineMarkdown)
          .join('')
          .replace(/\s+/g, ' ')
          .trim();
        const prefix = ordered ? `${index + 1}. ` : '- ';
        const lines = [`${'  '.repeat(depth)}${prefix}${label}`];
        nested.forEach(child => {
          lines.push(listMarkdown(child, child.tagName.toLowerCase() === 'ol', depth + 1));
        });
        return lines.join('\n');
      })
      .join('\n');
  }

  function tableMarkdown(table) {
    const rows = Array.from(table.querySelectorAll('tr')).map(row =>
      Array.from(row.children).map(cell =>
        inlineChildren(cell).replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim()));
    if (!rows.length) return '';
    const columnCount = Math.max(...rows.map(row => row.length));
    const pad = row => [...row, ...Array(Math.max(0, columnCount - row.length)).fill('')];
    return [
      `| ${pad(rows[0]).join(' | ')} |`,
      `| ${Array(columnCount).fill('---').join(' | ')} |`,
      ...rows.slice(1).map(row => `| ${pad(row).join(' | ')} |`),
    ].join('\n');
  }

  function blockMarkdown(node) {
    if (node.nodeType === Node.TEXT_NODE) return san(node.textContent).trim();
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const element = node;
    const tag = element.tagName.toLowerCase();
    if (element.classList.contains('nflsoj-cp')) return '';
    if (['script', 'style', 'noscript', 'button', 'textarea', 'input'].includes(tag)) return '';
    if (/^h[1-6]$/.test(tag)) return `${'#'.repeat(Number(tag[1]))} ${inlineChildren(element).trim()}`;
    if (tag === 'p') return inlineChildren(element).trim();
    if (tag === 'pre') return fencedCode(element);
    if (tag === 'ul') return listMarkdown(element, false);
    if (tag === 'ol') return listMarkdown(element, true);
    if (tag === 'table') return tableMarkdown(element);
    if (tag === 'hr') return '---';
    if (tag === 'blockquote') {
      return domToMarkdown(element).split('\n').map(line => `> ${line}`).join('\n');
    }
    if (tag === 'mjx-container') return inlineMarkdown(element);

    return Array.from(element.childNodes)
      .map(child => {
        if (child.nodeType === Node.ELEMENT_NODE) {
          const childTag = child.tagName.toLowerCase();
          if (['span', 'a', 'strong', 'b', 'em', 'i', 'code', 'sup', 'sub', 'img', 'mjx-container'].includes(childTag)) {
            return inlineMarkdown(child);
          }
        }
        return blockMarkdown(child);
      })
      .filter(part => part?.trim())
      .join('\n\n');
  }

  function domToMarkdown(root) {
    return Array.from(root.childNodes)
      .map(blockMarkdown)
      .filter(part => part?.trim())
      .join('\n\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function findRenderedMarkdown() {
    return Array.from(document.querySelectorAll('.content-font'))
      .find(element => element.querySelector('p,h1,h2,h3,h4,pre,ul,ol,table'));
  }

  // Copy a knowledge section through the next heading of equal/higher level.
  // cloneNode includes closed <details>; no need to expand or alter the page.
  function knowledgeMarkdown(heading) {
    const root = document.createElement('div');
    const level = Number(heading.tagName[1]);
    for (let node = heading; node; node = node.nextSibling) {
      if (node !== heading && /^H[1-6]$/.test(node.nodeName)
          && Number(node.nodeName[1]) <= level) break;
      root.appendChild(node.cloneNode(true));
    }
    root.querySelectorAll('.nflsoj-cp, summary').forEach(element => element.remove());
    while (root.lastChild && (root.lastChild.nodeName === 'HR'
        || root.lastChild.nodeType === Node.TEXT_NODE && !root.lastChild.textContent.trim())) {
      root.lastChild.remove();
    }
    return domToMarkdown(root);
  }

  // ── Contest description copy ─────────────────────────────────────────────
  function insertContestDescriptionCopyButton(route) {
    // Match the panel title in the contest overview without changing the page layout.
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let textNode;
    while ((textNode = walker.nextNode())) {
      if (san(textNode.textContent).trim() !== '比赛描述') continue;
      const label = textNode.parentElement;
      if (!label || label.closest('.content-font, button, script, style')) continue;
      if (label.querySelector('.nflsoj-cp-description')) continue;

      // Find the rendered description if available; the API is the first choice.
      let panel = label.parentElement;
      while (panel && panel !== document.body && !panel.querySelector('.content-font')) {
        panel = panel.parentElement;
      }
      const content = panel && panel !== document.body ? panel.querySelector('.content-font') : null;

      const button = makeButton('ui blue button nflsoj-cp-description', 'Copy MD');
      button.title = '复制比赛描述的 Markdown（含折叠详情）';
      button.style.cssText = 'float:right;margin-left:12px;position:relative;z-index:1';
      label.appendChild(button);
      button.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        copyWithFeedback(button, async () => {
          try {
            const data = await apiGet(`/api/contest/getContest?contestId=${route.contestId}&description=true`);
            if (typeof data.description === 'string' && data.description.trim()) {
              return data.description.replace(/\r\n?/g, '\n').trim();
            }
          } catch (error) {
            log('contest description API failed, using DOM:', error);
          }
          return content ? domToMarkdown(content) : '';
        });
      });
    }
  }

  function insertKnowledgeCopyButtons() {
    document.querySelectorAll('.content-font').forEach(content => {
      content.querySelectorAll('h1,h2,h3,h4,h5').forEach(section => {
        const title = section.cloneNode(true);
        title.querySelectorAll('.nflsoj-cp').forEach(button => button.remove());
        if (!/^知识点(?:详解|讲解|总结)?[：:]?$/.test(san(title.textContent).trim())) return;
        const sectionLevel = Number(section.tagName[1]);
        let topicLevel = null;
        for (let heading = section.nextElementSibling; heading; heading = heading.nextElementSibling) {
          if (!/^H[1-6]$/.test(heading.tagName)) continue;
          const level = Number(heading.tagName[1]);
          if (level <= sectionLevel) break;
          if (topicLevel === null) topicLevel = level;
          if (level !== topicLevel || heading.querySelector('.nflsoj-cp-knowledge')) continue;
          const button = makeButton('ui blue button nflsoj-cp-knowledge', 'Copy MD');
          button.title = '复制此知识点的 Markdown（含折叠详情）';
          button.style.marginLeft = '12px';
          button.style.verticalAlign = 'middle';
          heading.appendChild(button);
          button.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            copyWithFeedback(button, () => knowledgeMarkdown(heading));
          });
        }
      });
    });
  }

  // ── Problem statement ─────────────────────────────────────────────────────
  function problemTitle(header, data, inContest) {
    const originalHeader = header?.cloneNode(true);
    originalHeader?.querySelectorAll('.nflsoj-problem-title-id').forEach(label => label.remove());
    const rendered = san(originalHeader?.textContent || '').replace(/\s+/g, ' ').trim();
    if (rendered) return rendered;
    if (inContest) {
      const order = Number(data.meta?.displayOrder);
      const display = order >= 1 && order <= 26 ? String.fromCharCode(64 + order) : String(order || '');
      return `${display}. ${data.meta?.title || ''}`.trim();
    }
    return `#${data.meta?.id || ''}. ${data.meta?.title || ''}`.trim();
  }

  function problemMarkdown(header, data, inContest) {
    const parts = [`# ${problemTitle(header, data, inContest)}`];
    const metadata = [];
    if (data.judgeInfo?.time != null) metadata.push(`时间限制：${data.judgeInfo.time} ms`);
    if (data.judgeInfo?.memory != null) metadata.push(`空间限制：${data.judgeInfo.memory} MiB`);
    const ioFileStem = data.judgeInfo?.judge?.ioFileStem;
    if (ioFileStem) metadata.push(`文件名：${ioFileStem}`);
    if (metadata.length) parts.push(metadata.join('\n'));

    for (const section of data.contentSections || []) {
      let text = san(section.text || '').replace(/\r\n?/g, '\n').trim();
      if (!text) continue;
      const title = san(section.title || '').trim();
      if (title && !/^#{1,6}\s/.test(text)) text = `## ${title}\n\n${text}`;
      parts.push(text);
    }
    return parts.join('\n\n').trim();
  }

  async function loadProblemMarkdown(route, header) {
    const inContest = route.type === 'contestProblem';
    const path = inContest
      ? `/api/problem/getProblemInContest?contestId=${route.contestId}&displayOrder=${route.displayOrder}&contentSections=true&tags=true&judgeInfo=true&lastSubmissionAndLastAcceptedSubmission=true&discussionCount=true`
      : `/api/problem/getProblem?id=${route.problemId}&contentSections=true&tags=true&judgeInfo=true&discussionCount=true&lastSubmissionAndLastAcceptedSubmission=true&contests=true`;

    try {
      const data = await apiGet(path);
      return problemMarkdown(header, data, inContest);
    } catch (error) {
      log('problem API failed, using DOM fallback:', error);
      const content = findRenderedMarkdown();
      if (!content) throw error;
      const labels = Array.from(header?.parentElement?.querySelectorAll('.ui.label') || [])
        .filter(label => !label.classList.contains('nflsoj-cp-problem'))
        .map(label => san(label.textContent).replace(/\s+/g, ' ').trim())
        .filter(label => label && label !== '显示标签')
        .map(label => {
          if (/^\d+(?:\.\d+)?\s*ms$/i.test(label)) return `时间限制：${label}`;
          if (/^\d+(?:\.\d+)?\s*[KMGT]i?B$/i.test(label)) return `空间限制：${label}`;
          return label;
        });
      return [
        `# ${problemTitle(header, {}, inContest)}`,
        labels.join('\n'),
        domToMarkdown(content),
      ]
        .filter(Boolean)
        .join('\n\n');
    }
  }

  function insertProblemCopyButton(route) {
    if (document.querySelector('.nflsoj-cp-problem')) return;
    const header = document.querySelector('h1.ui.header');
    if (!header) return;

    const labelRow = Array.from(header.parentElement?.children || [])
      .find(element => Array.from(element.children)
        .some(child => child.classList.contains('ui') && child.classList.contains('label')));
    if (!labelRow) return;

    const button = makeButton('ui teal label nflsoj-cp-problem', 'Copy MD', 'a');
    const icon = document.createElement('i');
    icon.className = 'copy outline icon';
    icon.setAttribute('aria-hidden', 'true');
    button.prepend(icon);
    button.dataset.nflsojIdleHtml = button.innerHTML;
    button.style.cursor = 'pointer';
    labelRow.appendChild(button);

    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      copyWithFeedback(button, () => loadProblemMarkdown(route, header));
    });
  }

  // ── Submission code ───────────────────────────────────────────────────────
  const CODE_COPY_NOTE = '优先复制原文；图片代码按绘制文本提取，换行统一为 LF，无法恢复行末 Tab 或渲染器省略的末尾换行。';
  let codeDisplayAssetsPromise;

  const codeCache = new Map();
  const codeCacheMax = 32;
  let lastApiDetailAt = 0;
  let assetDiscoveryFailed = false;

  async function detailPacing() {
    const delay = Math.max(0, 350 - (Date.now() - lastApiDetailAt));
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    lastApiDetailAt = Date.now();
  }

  async function fetchScriptText(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const response = await fetch(url, { signal: controller.signal, credentials: 'same-origin' });
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${url}`);
      return await response.text();
    } finally {
      clearTimeout(timer);
    }
  }

  // Only inspect already-loaded resource URLs; at most two extra JS requests on demand.
  function findAsset(source, pattern, base) {
    const name = source.match(pattern)?.[0];
    return name ? new URL(name, base).href : '';
  }

  function loadCodeDisplayAssets() {
    if (assetDiscoveryFailed) return Promise.reject(new Error('Code renderer unavailable; no repeat scan'));
    if (!codeDisplayAssetsPromise) {
      codeDisplayAssetsPromise = (async () => {
        const resources = performance.getEntriesByType('resource')
          .map(entry => entry.name)
          .filter(url => { try { return new URL(url).origin === location.origin; } catch (_) { return false; } });
        const codeJs = /(?:^|\/)code_display(?:[._-][\w-]+)?\.js(?:\?|$)/i;
        const wasm = /code_display(?:[._-][\w-]+)?_bg(?:[._-][\w-]+)?\.wasm/i;
        const codeMatch = /code_display(?:[._-][\w-]+)?\.js/i;
        let moduleUrl = resources.find(url => codeJs.test(new URL(url).pathname));
        let wasmUrl = resources.find(url => wasm.test(new URL(url).pathname));
        const formatterUrl = resources.find(url => /\/CodeFormatter(?:[._-][\w-]+)?\.js(?:\?|$)/i.test(url));
        const entry = document.querySelector('script[type="module"][src]');
        // A hashed entry module may no longer mention CodeFormatter at all.
        if (!moduleUrl) {
          const candidate = formatterUrl || (entry?.src && new URL(entry.src).origin === location.origin ? entry.src : '');
          if (candidate) {
            const source = await fetchScriptText(candidate);
            moduleUrl = findAsset(source, codeMatch, candidate);
            if (!moduleUrl && !formatterUrl) {
              const formatter = findAsset(source, /CodeFormatter(?:[._-][\w-]+)?\.js/i, candidate);
              if (formatter) moduleUrl = findAsset(await fetchScriptText(formatter), codeMatch, formatter);
            }
          }
        }
        if (!moduleUrl) throw new Error('Renderer JS not found in loaded site assets');
        if (!wasmUrl) {
          const source = await fetchScriptText(moduleUrl);
          wasmUrl = findAsset(source, wasm, moduleUrl);
          // wasm-bindgen normally derives this path from the JS filename.
          if (!wasmUrl) wasmUrl = new URL(moduleUrl.replace(/\.js(?:\?.*)?$/i, '_bg.wasm')).href;
        }
        return { moduleUrl, wasmUrl };
      })().catch(error => {
        assetDiscoveryFailed = true;
        throw error;
      });
    }
    return codeDisplayAssetsPromise;
  }

  function readableCodeFromPage(element) {
    if (!element) return '';
    const text = element.querySelector('code')?.textContent || element.textContent || '';
    const trimmed = text.trim();
    if (!trimmed || /^(?:显示原始代码|格式化代码|Loading|Copy Code)$/i.test(trimmed)) return '';
    return text.replace(/\r\n?/g, '\n');
  }

  // Runs in a disposable worker. It does not modify the page's renderer.
  function renderedCodeWorker() {
    self.onmessage = async event => {
      let display;
      let gutterProbe;
      try {
        const { moduleUrl, wasmUrl, content } = event.data;
        const { default: init, CodeDisplay } = await import(moduleUrl);
        await init({ module_or_path: wasmUrl });
        display = typeof content.text === 'string'
          ? CodeDisplay.fromPlaintext(content.text, content.language, false)
          : new CodeDisplay(content.encryptedText, content.language, false);

        // Unit character advances/line height make coordinates independent of fonts.
        // A wide logical viewport prevents wrapping; the actual canvas is only 1x1.
        const wrapWidth = 1e9;
        const height = display.measureHeight(wrapWidth, 1, 1, 1, 0);
        if (!Number.isInteger(height) || height < 1 || height > 1e6) {
          throw new Error('Unsupported code display height');
        }
        const lines = Array.from({ length: height }, () => ({ parts: [], column: 0 }));
        const context = new OffscreenCanvas(1, 1).getContext('2d');
        if (!context) throw new Error('OffscreenCanvas 2D is unavailable');
        // Measure the renderer's line-number gutter using an unindented marker.
        // Keep the same line count so digit-dependent gutter widths also match.
        let measuringGutter = true;
        let codeStart;
        const prototype = OffscreenCanvasRenderingContext2D.prototype;
        prototype.fillText = new Proxy(prototype.fillText, {
          apply(original, receiver, args) {
            const [text, drawnX, y] = args;
            if (measuringGutter) {
              if (text === 'X') codeStart = drawnX;
              return Reflect.apply(original, receiver, args);
            }
            if (drawnX < codeStart && text === String(y + 1)) {
              return Reflect.apply(original, receiver, args);
            }
            const x = drawnX - codeStart;
            const line = lines[y];
            if (typeof text !== 'string' || !Number.isInteger(x) || !Number.isInteger(y)
                || !line || x < line.column || x >= wrapWidth) {
              throw new Error('Unsupported code display coordinates');
            }
            // Spaces remain in the drawn strings. Gaps come from four-column tabs.
            while (line.column < x) {
              const nextTab = line.column + 4 - line.column % 4;
              if (nextTab > x) throw new Error('Unsupported code display tab width');
              line.parts.push('\t');
              line.column = nextTab;
            }
            line.parts.push(text);
            line.column += Array.from(text).length;
            return Reflect.apply(original, receiver, args);
          },
        });
        gutterProbe = CodeDisplay.fromPlaintext('\n'.repeat(height - 1) + 'X', content.language, false);
        gutterProbe.paint(context, wrapWidth, 1, 1, 1, 0, height - 1, 1);
        if (!Number.isInteger(codeStart) || codeStart < 0 || codeStart >= wrapWidth) {
          throw new Error('Unsupported code display gutter');
        }
        measuringGutter = false;
        display.paint(context, wrapWidth, 1, 1, 1, 0, 0, height);
        // Preserve rendered empty lines; the renderer may omit the final newline.
        const code = lines.map(line => line.parts.join('')).join('\n');
        self.postMessage({ code });
      } catch (error) {
        self.postMessage({ error: String(error?.message || error) });
      } finally {
        gutterProbe?.free();
        display?.free();
        self.close();
      }
    };
  }

  async function extractRenderedCode(content) {
    const assets = await loadCodeDisplayAssets();
    const source = `(${renderedCodeWorker.toString()})();`;
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    let worker;
    let timer;
    try {
      worker = new Worker(url, { type: 'module', name: 'nflsoj-copy-code' });
      return await new Promise((resolve, reject) => {
        timer = setTimeout(() => {
          worker.terminate();
          reject(new Error('Code extraction timed out'));
        }, 9000);
        worker.onerror = event => reject(new Error(event.message || 'Code extraction worker failed'));
        worker.onmessageerror = () => reject(new Error('Invalid code extraction response'));
        worker.onmessage = ({ data }) => {
          if (data.error) reject(new Error(data.error));
          else if (typeof data.code === 'string') resolve(data.code);
          else reject(new Error('Missing extracted code'));
        };
        worker.postMessage({ ...assets, content });
      });
    } finally {
      clearTimeout(timer);
      worker?.terminate();
      URL.revokeObjectURL(url);
    }
  }

  async function loadSubmissionCode(submissionId, fallbackElement, contestId) {
    const submission = await loadSubmission(submissionId, fallbackElement, contestId);
    return submission.code;
  }

  async function loadSubmission(submissionId, fallbackElement, contestId) {
    const key = `${contestId || ''}:${submissionId}`;
    if (codeCache.has(key)) return codeCache.get(key);
    const work = (async () => {
      let data;
      try {
        await detailPacing();
        const path = contestId
          ? `/api/submission/getSubmissionDetailInContest?submissionId=${submissionId}&contestId=${contestId}`
          : `/api/submission/getSubmissionDetail?submissionId=${submissionId}`;
        data = await apiGet(path);
      } catch (error) {
        const fallback = readableCodeFromPage(fallbackElement);
        if (fallback) return { code: fallback, meta: {} };
        throw error;
      }
      if (data.permissions?.canViewCode === false) return { code: '', meta: data.meta || {} };
      let code = '';
      if (typeof data.content?.text === 'string') code = data.content.text;
      else {
        code = readableCodeFromPage(fallbackElement);
        if (!code && data.content?.encryptedText) {
          code = await extractRenderedCode(data.content);
        }
      }
      return { code, meta: data.meta || {} };
    })();
    codeCache.set(key, work);
    if (codeCache.size > codeCacheMax) codeCache.delete(codeCache.keys().next().value);
    try { return await work; }
    catch (error) { codeCache.delete(key); throw error; }
  }

  function findShowRawButton() {
    return Array.from(document.querySelectorAll('button'))
      .find(button => [
        button.textContent,
        button.getAttribute('aria-label'),
        button.getAttribute('title'),
      ].some(label => ['显示原始代码', '格式化代码'].includes(san(label).trim())));
  }

  function insertSubmissionCopyButton(route) {
    if (document.querySelector('.nflsoj-cp-code')) return;
    const showRawButton = findShowRawButton();
    if (!showRawButton) return;
    const sourcePre = showRawButton.closest('.ui.segment')?.querySelector('pre');

    const button = makeButton('ui blue button nflsoj-cp-code', 'Copy Code');
    button.title = CODE_COPY_NOTE;
    showRawButton.insertAdjacentElement('beforebegin', button);
    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      copyWithFeedback(button, () => loadSubmissionCode(route.submissionId, sourcePre, route.contestId));
    });
  }

  // ── Statistics: copy codes on current page / best codes ───────────────────
  const BEST_STATISTICS = [
    { type: 'MinAnswerSize', metric: 'answerSize' },
    { type: 'Fastest', metric: 'timeUsed' },
    { type: 'MinMemory', metric: 'memoryUsed' },
  ];
  const BEST_CODE_COUNT = 15;
  const BEST_PER_METRIC_COUNT = 3;

  function formatFileSize(bytes) {
    let value = Number(bytes);
    if (!Number.isFinite(value)) return '';

    let unit = 'B';
    for (const nextUnit of ['K', 'M', 'G', 'T']) {
      if (value < 1000) break;
      value /= 1024;
      unit = nextUnit;
    }

    const rounded = value === Math.round(value) ? String(value) : value.toFixed(1);
    return `${rounded} ${unit}`;
  }

  function displayedSubmissionMetrics(row) {
    const timeCell = row.querySelector('[class*="_columnTime_"]');
    const memoryCell = row.querySelector('[class*="_columnMemory_"]');
    const answerCell = row.querySelector('[class*="_columnAnswer_"]');
    const answerSize = Array.from(answerCell?.querySelectorAll('[title]') || [])
      .map(element => san(element.getAttribute('title')).trim())
      .find(text => /^\d+\s+B$/.test(text));
    return {
      time: san(timeCell?.textContent).trim(),
      memory: san(memoryCell?.textContent).trim(),
      answerSize: answerSize || san(answerCell?.textContent).trim().split('/').pop().trim(),
    };
  }

  function submissionInfoLine(meta, fallback = {}) {
    const time = meta.timeUsed != null
      ? `${Math.round(Number(meta.timeUsed) / 1e6)} ms`
      : fallback.time || '-';
    const memory = meta.memoryUsed != null
      ? formatFileSize(meta.memoryUsed)
      : fallback.memory || '-';
    const answerSize = meta.answerSize != null
      ? formatFileSize(meta.answerSize)
      : fallback.answerSize || '-';
    return `用时：${time}，内存：${memory}，长度：${answerSize}`;
  }

  function collectStatisticsSubmissions() {
    const seen = new Set();
    const submissions = [];
    document.querySelectorAll('table tbody tr').forEach(row => {
      for (const link of row.querySelectorAll('a[href]')) {
        const pathname = new URL(link.href, location.href).pathname;
        const match = pathname.match(/^\/(?:c\/\d+\/)?s\/(\d+)\/?$/);
        if (!match || seen.has(match[1])) continue;
        seen.add(match[1]);
        submissions.push({ id: match[1], displayedMetrics: displayedSubmissionMetrics(row) });
        break;
      }
    });
    return submissions;
  }

  async function mapLimit(items, limit, mapper) {
    const result = Array(items.length);
    let next = 0;
    async function worker() {
      while (next < items.length) {
        const index = next++;
        result[index] = await mapper(items[index], index);
      }
    }
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
    return result;
  }

  function submissionMetric(submission, metric) {
    const value = Number(submission[metric]);
    return Number.isFinite(value) ? value : Infinity;
  }

  function submissionUsername(submission) {
    const submitter = submission.submitter;
    if (typeof submitter === 'string') return san(submitter).trim();
    return san(submitter?.username || '').trim();
  }

  function compareByMetric(metric) {
    return (left, right) =>
      submissionMetric(left, metric) - submissionMetric(right, metric)
      || left.compositeScore - right.compositeScore
      || Number(left.id) - Number(right.id);
  }

  function addPercentileScores(candidates) {
    const weights = { answerSize: 0.5, timeUsed: 0.3, memoryUsed: 0.2 };
    candidates.forEach(candidate => { candidate.compositeScore = 0; });

    Object.entries(weights).forEach(([metric, weight]) => {
      const sorted = [...candidates].sort((left, right) =>
        submissionMetric(left, metric) - submissionMetric(right, metric));
      const denominator = Math.max(1, sorted.length - 1);
      sorted.forEach((candidate, index) => {
        candidate.compositeScore += weight * index / denominator;
      });
    });
  }

  function selectBestCandidates(candidates) {
    addPercentileScores(candidates);
    const selected = [];
    const selectedIds = new Set();
    const selectedUsers = new Set();

    function add(candidate) {
      const id = String(candidate.id);
      const username = submissionUsername(candidate);
      if (selectedIds.has(id) || username && selectedUsers.has(username)) return false;
      selected.push(candidate);
      selectedIds.add(id);
      if (username) selectedUsers.add(username);
      return true;
    }

    BEST_STATISTICS.forEach(({ metric }) => {
      let added = 0;
      for (const candidate of [...candidates].sort(compareByMetric(metric))) {
        if (add(candidate) && ++added >= BEST_PER_METRIC_COUNT) break;
      }
    });

    const byComposite = [...candidates].sort((left, right) =>
      left.compositeScore - right.compositeScore
      || submissionMetric(left, 'answerSize') - submissionMetric(right, 'answerSize')
      || submissionMetric(left, 'timeUsed') - submissionMetric(right, 'timeUsed')
      || submissionMetric(left, 'memoryUsed') - submissionMetric(right, 'memoryUsed'));
    for (const candidate of byComposite) {
      if (selected.length >= BEST_CODE_COUNT) break;
      add(candidate);
    }

    return selected.sort((left, right) =>
      left.compositeScore - right.compositeScore
      || submissionMetric(left, 'answerSize') - submissionMetric(right, 'answerSize')
      || submissionMetric(left, 'timeUsed') - submissionMetric(right, 'timeUsed')
      || submissionMetric(left, 'memoryUsed') - submissionMetric(right, 'memoryUsed'));
  }

  async function loadBestCandidates(problemId) {
    const responses = [];
    for (const { type } of BEST_STATISTICS) {
      responses.push(await apiGet(
        `/api/submission/querySubmissionStatistics?problemId=${problemId}`
        + `&statisticsType=${type}&skipCount=0&takeCount=10`,
      ));
      if (responses.length < BEST_STATISTICS.length) await new Promise(resolve => setTimeout(resolve, 350));
    }

    const byId = new Map();
    responses.forEach(response => {
      (response.submissions || []).forEach(submission => {
        const id = String(submission.id);
        if (!byId.has(id)) byId.set(id, submission);
      });
    });
    return selectBestCandidates([...byId.values()]);
  }

  function insertStatisticsCopyButtons(route) {
    const header = Array.from(document.querySelectorAll('h1.ui.header'))
      .find(element => san(element.textContent).includes('满分提交'));
    if (!header || !document.querySelector('table tbody tr')) return;

    let button = document.querySelector('.nflsoj-cp-stats');
    if (!button && isFeatureEnabled('copyStatistics')) {
      button = makeButton('ui small blue button nflsoj-cp-stats', 'Copy Code');
      button.title = CODE_COPY_NOTE;
      button.style.marginLeft = '12px';
      button.style.verticalAlign = 'middle';
      header.appendChild(button);

      button.addEventListener('click', async event => {
        event.preventDefault();
        event.stopPropagation();
        if (button.dataset.nflsojBusy === 'true') return;

        const submissions = collectStatisticsSubmissions();
        if (!submissions.length) {
          finishButton(button, 'Empty!');
          return;
        }

        button.dataset.nflsojBusy = 'true';
        button.style.pointerEvents = 'none';
        let completed = 0;
        button.textContent = `Loading 0/${Math.min(submissions.length, 20)}…`;

        try {
          const loaded = await mapLimit(submissions.slice(0, 20), 1, async submission => {
            try {
              const detail = await loadSubmission(submission.id);
              if (!detail.code.trim()) return '';
              return `${submissionInfoLine(detail.meta, submission.displayedMetrics)}\n`
                + detail.code.trimEnd();
            } catch (_) {
              return '';
            } finally {
              completed++;
              button.textContent = `Loading ${completed}/${Math.min(submissions.length, 20)}…`;
            }
          });
          const valid = loaded.filter(Boolean);
          if (!valid.length) {
            finishButton(button, 'Empty!');
            return;
          }
          const ok = await clip(valid.join('\n\n\n\n'));
          finishButton(button, ok ? `Copied ${valid.length}!` : 'Failed');
        } catch (error) {
          log('statistics copy failed:', error);
          finishButton(button, 'Error!');
        }
      });
    }

    if (!isFeatureEnabled('copyBestCode') || document.querySelector('.nflsoj-cp-best')) return;
    const bestButton = makeButton('ui small teal button nflsoj-cp-best', 'Copy Best Code');
    bestButton.title = CODE_COPY_NOTE;
    bestButton.style.marginLeft = '8px';
    bestButton.style.verticalAlign = 'middle';
    header.appendChild(bestButton);

    bestButton.addEventListener('click', async event => {
      event.preventDefault();
      event.stopPropagation();
      if (bestButton.dataset.nflsojBusy === 'true') return;

      bestButton.dataset.nflsojBusy = 'true';
      bestButton.style.pointerEvents = 'none';
      bestButton.textContent = 'Loading lists…';

      try {
        const candidates = await loadBestCandidates(route.problemId);
        if (!candidates.length) {
          finishButton(bestButton, 'Empty!');
          return;
        }

        let completed = 0;
        bestButton.textContent = `Loading 0/${candidates.length}…`;
        const loaded = await mapLimit(candidates, 1, async candidate => {
          try {
            const detail = await loadSubmission(candidate.id);
            if (!detail.code.trim()) return '';
            return `${submissionInfoLine({ ...candidate, ...detail.meta })}\n`
              + detail.code.trimEnd();
          } catch (_) {
            return '';
          } finally {
            completed++;
            bestButton.textContent = `Loading ${completed}/${candidates.length}…`;
          }
        });
        const valid = loaded.filter(Boolean);
        if (!valid.length) {
          finishButton(bestButton, 'Empty!');
          return;
        }
        const ok = await clip(valid.join('\n\n\n\n'));
        finishButton(bestButton, ok ? `Copied ${valid.length}!` : 'Failed');
      } catch (error) {
        log('best code copy failed:', error);
        finishButton(bestButton, 'Error!');
      }
    });
  }

  // ── Discussion / solution ─────────────────────────────────────────────────
  async function loadDiscussionMarkdown(discussionId, titleElement) {
    const path = `/api/discussion/getDiscussionAndReplies?queryRepliesType=HeadTail&discussionId=${discussionId}&getDiscussion=true&headTakeCount=20&tailTakeCount=20`;
    try {
      const data = await apiGet(path);
      const title = san(data.discussion?.meta?.title || titleElement?.textContent || '').trim();
      const body = san(data.discussion?.content || '').replace(/\r\n?/g, '\n').trim();
      return [`# ${title}`, body].filter(Boolean).join('\n\n');
    } catch (error) {
      log('discussion API failed, using DOM fallback:', error);
      const content = findRenderedMarkdown();
      if (!content) throw error;
      const title = san(titleElement?.textContent || '').replace(/\s+/g, ' ').trim();
      return [`# ${title}`, domToMarkdown(content)].filter(Boolean).join('\n\n');
    }
  }

  function insertDiscussionCopyButton(route) {
    if (document.querySelector('.nflsoj-cp-discussion')) return;
    const title = document.querySelector('.ui.large.header');
    const newDiscussion = document.querySelector('a.ui.button[href^="/d/new"]');
    if (!title) return;

    const button = makeButton('ui blue button nflsoj-cp-discussion', 'Copy MD');
    if (newDiscussion?.parentElement) newDiscussion.parentElement.appendChild(button);
    else title.insertAdjacentElement('afterend', button);

    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      copyWithFeedback(button, () => loadDiscussionMarkdown(route.discussionId, title));
    });
  }

  // ── Video downloader (isolated module, original v2.1) ──────────────────
  const videoDownloader = (() => {
    // 新版视频使用 MPEG-DASH + ClearKey，音频和视频是两个独立的加密 MP4。
    // ffmpeg.wasm 只做解密和封装（-c copy），不会重新编码或降低画质。
    const FFMPEG_CDNS = [
      'https://unpkg.com/',
      'https://cdn.jsdelivr.net/npm/',
      'https://fastly.jsdelivr.net/npm/',
    ];
    const FFMPEG_WRAPPER_PATH = '@ffmpeg/ffmpeg@0.12.15/dist/esm/';
    const FFMPEG_CORE_PATH = '@ffmpeg/core@0.12.10/dist/esm/';
    const FFMPEG_LOAD_TIMEOUT = 180_000;
    const DOWNLOAD_JOB_TIMEOUT = 30 * 60_000;
    const DOWNLOAD_CHUNK_SIZE = 4 * 1024 * 1024;
    const DOWNLOAD_CONCURRENCY = 4;
    const DOWNLOAD_RETRIES = 4;
    const DOWNLOAD_TIMEOUT = 120_000;
    const DEBUG = false;

    function log(...args) {
      if (DEBUG) console.log('[NFLSOJ-Video]', ...args);
    }

    function delay(milliseconds) {
      return new Promise(resolve => setTimeout(resolve, milliseconds));
    }

    function currentVideoUuid() {
      const match = location.pathname.match(/^\/videoshow\/([^/]+)\/?$/);
      return match ? decodeURIComponent(match[1]) : '';
    }

    function getAppToken() {
      for (const key of ['appState', 'session-swr']) {
        try {
          const value = JSON.parse(localStorage.getItem(key) || 'null');
          if (typeof value?.token === 'string' && value.token) return value.token;
        } catch (_) { }
      }
      return '';
    }

    async function apiGet(path, signal) {
      const token = getAppToken();
      const headers = token
        ? { Authorization: token.startsWith('Bearer ') ? token : `Bearer ${token}` }
        : {};
      const response = await fetch(path, { headers, cache: 'no-store', signal });
      if (!response.ok) throw new Error(`视频接口请求失败（HTTP ${response.status}）`);
      return response.json();
    }

    async function withRetry(description, operation, signal) {
      let lastError;
      for (let attempt = 0; attempt < DOWNLOAD_RETRIES; attempt++) {
        signal?.throwIfAborted();
        try {
          return await operation();
        } catch (error) {
          signal?.throwIfAborted();
          lastError = error;
          log(`${description} attempt ${attempt + 1} failed:`, error);
          if (attempt + 1 < DOWNLOAD_RETRIES) await delay(500 * 2 ** attempt);
        }
      }
      throw new Error(`${description}失败：${lastError?.message || lastError}`);
    }

    async function fetchRange(url, start, end, description, signal) {
      return withRetry(description, async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT);
        try {
          const response = await fetch(url, {
            headers: { Range: `bytes=${start}-${end}` },
            credentials: 'omit',
            cache: 'no-store',
            signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
          });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          return {
            data: new Uint8Array(await response.arrayBuffer()),
            contentRange: response.headers.get('content-range') || '',
          };
        } finally {
          clearTimeout(timer);
        }
      }, signal);
    }

    async function getRemoteFileSize(url, description, signal) {
      const { data, contentRange } = await fetchRange(url, 0, 0, description, signal);
      const match = contentRange.match(/\/(\d+)$/);
      if (data.byteLength !== 1) throw new Error(`${description}探测响应长度错误`);
      if (!match) throw new Error(`${description}未返回文件大小`);
      return Number(match[1]);
    }

    async function downloadRemoteFile(url, size, description, onChunk, signal) {
      const controller = new AbortController();
      const groupSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
      const output = new Uint8Array(size);
      const ranges = [];
      for (let start = 0; start < size; start += DOWNLOAD_CHUNK_SIZE) {
        ranges.push({
          start,
          end: Math.min(size - 1, start + DOWNLOAD_CHUNK_SIZE - 1),
        });
      }

      let nextRange = 0;
      async function worker() {
        while (nextRange < ranges.length) {
          groupSignal.throwIfAborted();
          const { start, end } = ranges[nextRange++];
          const { data: chunk } = await fetchRange(
            url,
            start,
            end,
            `${description} ${start}-${end}`,
            groupSignal,
          );
          const expectedLength = end - start + 1;
          if (chunk.byteLength !== expectedLength) {
            throw new Error(
              `${description}分块长度错误：需要 ${expectedLength}，实际 ${chunk.byteLength}`,
            );
          }
          output.set(chunk, start);
          onChunk(chunk.byteLength);
        }
      }

      const workerCount = Math.min(DOWNLOAD_CONCURRENCY, ranges.length);
      const workers = Array.from({ length: workerCount }, worker);
      try {
        await Promise.all(workers);
      } catch (error) {
        controller.abort(error);
        await Promise.allSettled(workers);
        throw error;
      }
      return output;
    }

    function updateButton(button, text) {
      button.textContent = text;
      button.title = text;
    }

    function finishButton(button, text) {
      updateButton(button, text);
      setTimeout(() => {
        updateButton(button, '下载视频');
        button.disabled = false;
        delete button.dataset.nflsojBusy;
      }, 1800);
    }

    async function fetchFfmpegAsset(path, binary, signal) {
      const failures = [];
      for (const base of FFMPEG_CDNS) {
        signal.throwIfAborted();
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), binary ? 60000 : 15000);
        try {
          const response = await fetch(base + path, {
            cache: 'force-cache',
            credentials: 'omit',
            signal: AbortSignal.any([signal, controller.signal]),
          });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          if (binary) {
            const data = await response.arrayBuffer();
            const magic = new Uint8Array(data, 0, Math.min(4, data.byteLength));
            if (magic.join(',') !== '0,97,115,109') throw new Error('响应不是 WASM 文件');
            return data;
          }
          const source = await response.text();
          if (!source.trim() || /^\s*</.test(source)) throw new Error('响应不是 JavaScript 文件');
          return source;
        } catch (error) {
          signal.throwIfAborted();
          failures.push(`${new URL(base).hostname}: ${error?.message || error}`);
        } finally {
          clearTimeout(timer);
        }
      }
      throw new Error(`加载 ${path.split('/').pop()} 失败（${failures.join('；')}）`);
    }

    async function createFfmpeg(button, signal) {
      updateButton(button, '加载合并器…');
      const controller = new AbortController();
      const loadSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
      const timer = setTimeout(() => controller.abort(new Error('加载合并器超时，请重试')), FFMPEG_LOAD_TIMEOUT);
      const urls = [];
      let ffmpeg;
      let requests = [];
      const makeBlob = (data, type = 'text/javascript') => {
        const url = URL.createObjectURL(new Blob([data], { type }));
        urls.push(url);
        return url;
      };
      const dispose = () => {
        ffmpeg?.terminate();
        urls.splice(0).forEach(url => URL.revokeObjectURL(url));
      };

      try {
        // 先用可切换源的 fetch 获取完整依赖，再导入本地 Blob，避免跨域模块依赖链中途失败。
        const names = ['const.js', 'errors.js', 'utils.js', 'worker.js', 'classes.js'];
        requests = [
          ...names.map(name => fetchFfmpegAsset(FFMPEG_WRAPPER_PATH + name, false, loadSignal)),
          fetchFfmpegAsset(FFMPEG_CORE_PATH + 'ffmpeg-core.js', false, loadSignal),
          fetchFfmpegAsset(FFMPEG_CORE_PATH + 'ffmpeg-core.wasm', true, loadSignal),
        ];
        const assets = await Promise.all(requests);
        loadSignal.throwIfAborted();
        const modules = new Map();
        names.forEach((name, index) => {
          const source = assets[index].replace(/(["'])\.\/([\w-]+\.js)\1/g, (match, quote, dependency) => {
            const url = modules.get(dependency);
            if (!url) throw new Error(`未识别的合并器依赖：${dependency}`);
            return `${quote}${url}${quote}`;
          });
          modules.set(name, makeBlob(source));
        });
        const { FFmpeg } = await import(modules.get('classes.js'));
        loadSignal.throwIfAborted();
        ffmpeg = new FFmpeg();
        if (DEBUG) ffmpeg.on('log', ({ message }) => log('ffmpeg:', message));
        await ffmpeg.load({
          classWorkerURL: modules.get('worker.js'),
          coreURL: makeBlob(assets[names.length]),
          wasmURL: makeBlob(assets[names.length + 1], 'application/wasm'),
        }, { signal: loadSignal });
        return { ffmpeg, dispose };
      } catch (error) {
        controller.abort(error);
        dispose();
        await Promise.allSettled(requests);
        throw error;
      } finally {
        clearTimeout(timer);
      }
    }

    function safeFilename(name, fallback) {
      const cleaned = String(name || '')
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/[. ]+$/, '')
        .slice(0, 120);
      return `${cleaned || fallback}.mp4`;
    }

    function saveBlob(blob, filename) {
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }

    let activeDownloadController = null;

    async function downloadVideo(button, displayUuid) {
      const controller = new AbortController();
      activeDownloadController = controller;
      const { signal } = controller;
      let merger;
      const abortMerger = () => merger?.dispose();
      signal.addEventListener('abort', abortMerger, { once: true });
      const timer = setTimeout(() => controller.abort(new Error('视频下载超时，请重试')), DOWNLOAD_JOB_TIMEOUT);
      try {
        const info = await apiGet(
          `/api/video/getVideo?displayUuid=${encodeURIComponent(displayUuid)}`,
          signal,
        );
        if (info.status !== 'ready') throw new Error('视频尚未转码完成');
        if (!info.videoUrl || !info.audioUrl || !info.keyHex) {
          throw new Error('视频接口缺少下载地址或解密密钥');
        }

        // 先确认合并器可用，避免下载完整音视频后才发现依赖无法加载。
        merger = await createFfmpeg(button, signal);
        const { ffmpeg } = merger;
        updateButton(button, '读取文件信息…');
        const [videoSize, audioSize] = await Promise.all([
          getRemoteFileSize(info.videoUrl, '读取视频轨道', signal),
          getRemoteFileSize(info.audioUrl, '读取音频轨道', signal),
        ]);
        const totalSize = videoSize + audioSize;
        let downloaded = 0;
        const onChunk = bytes => {
          downloaded += bytes;
          updateButton(button, `下载 ${Math.min(100, Math.round(downloaded / totalSize * 100))}%`);
        };
        const videoData = await downloadRemoteFile(info.videoUrl, videoSize, '下载视频轨道', onChunk, signal);
        const audioData = await downloadRemoteFile(info.audioUrl, audioSize, '下载音频轨道', onChunk, signal);
        const inputVideo = 'nflsoj-encrypted-video.mp4';
        const inputAudio = 'nflsoj-encrypted-audio.mp4';
        const outputFile = 'nflsoj-output.mp4';

        updateButton(button, '准备音视频…');
        await ffmpeg.writeFile(inputVideo, videoData);
        await ffmpeg.writeFile(inputAudio, audioData);

        ffmpeg.on('progress', ({ progress }) => {
          if (!Number.isFinite(progress)) return;
          const percent = Math.max(0, Math.min(99, Math.round(progress * 100)));
          updateButton(button, `合并 ${percent}%`);
        });
        updateButton(button, '解密并合并…');
        const exitCode = await ffmpeg.exec([
          '-hide_banner',
          '-loglevel', 'error',
          '-decryption_key', info.keyHex,
          '-i', inputVideo,
          '-decryption_key', info.keyHex,
          '-i', inputAudio,
          '-map', '0:v:0',
          '-map', '1:a:0',
          '-c', 'copy',
          '-movflags', '+faststart',
          '-y', outputFile,
        ], 10 * 60_000, { signal });
        if (exitCode !== 0) throw new Error(`合并器退出码 ${exitCode}`);

        updateButton(button, '生成文件…');
        const output = await ffmpeg.readFile(outputFile);
        signal.throwIfAborted();
        saveBlob(
          new Blob([output], { type: 'video/mp4' }),
          safeFilename(info.displayName, `nflsoj_${displayUuid}`),
        );
      } catch (error) {
        signal.throwIfAborted();
        throw error;
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', abortMerger);
        controller.abort();
        if (activeDownloadController === controller) activeDownloadController = null;
        // 文件系统随一次性工作线程一起释放；线程异常时也不会卡在 deleteFile。
        merger?.dispose();
      }
    }

    function makeDownloadButton(displayUuid) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ui red button nflsoj-video-download';
      button.dataset.nflsojVideoUuid = displayUuid;
      button.textContent = '下载视频';
      button.title = '下载视频';
      button.style.cssText = [
        'position:fixed',
        'right:24px',
        'bottom:24px',
        'z-index:99999',
        'min-width:112px',
        'box-shadow:0 2px 10px rgba(0,0,0,.22)',
      ].join(';');

      button.addEventListener('click', async () => {
        if (button.dataset.nflsojBusy === 'true') return;
        button.dataset.nflsojBusy = 'true';
        button.disabled = true;
        updateButton(button, '准备下载…');
        try {
          await downloadVideo(button, displayUuid);
          finishButton(button, '已开始保存');
        } catch (error) {
          if (!isFeatureEnabled('videoDownload')) return;
          console.error('[NFLSOJ-Video] download failed:', error);
          finishButton(button, '下载失败');
          alert(`视频下载失败：${error?.message || error}`);
        }
      });
      return button;
    }

    function enhanceCurrentPage(enabled) {
      if (!enabled) activeDownloadController?.abort();
      const displayUuid = currentVideoUuid();
      const oldButton = document.querySelector('.nflsoj-video-download');
      if (!enabled || !displayUuid) {
        oldButton?.remove();
        return;
      }
      if (oldButton?.dataset.nflsojVideoUuid === displayUuid) return;
      oldButton?.remove();

      // 等 React 把新版播放器挂载出来，避免在路由过渡阶段提前显示按钮。
      if (!document.querySelector('video')) return;
      document.body.appendChild(makeDownloadButton(displayUuid));
    }

    return { enhanceCurrentPage };
  })();

  // ── Personal contest wrongbook (v3.1.1 DOM only) ────────────────────────────────────
  const wrongbook = (() => {
    const STORE = 'wrongbook';
    let account = '', records = [], loaded = false, loading = false;
    let activeJob = null, visit = '', lastScan = '', notice = '', panelScope = '';
    let panel = null, panelBody, panelStatus, panelSearch, panelFilter, panelCount, exportButton;
    let selection = new Set(), visible = [], readGeneration = 0;
    const clean = value => san(String(value ?? '')).replace(/\s+/g, ' ').trim();
    const letter = n => n <= 26 ? String.fromCharCode(64 + n) : String(n);
    const validId = x => /^[1-9]\d*$/.test(String(x ?? ''));
    const linkOf = id => `https://nflsoi.cc:20035/p/${id}`;
    const rowKey = p => `${p.contestId}:${p.order}`;
    const isPending = p => p.status === 'wrong' || p.status === 'unsubmitted';
    const statusName = p => ({wrong:'未 AC', unsubmitted:'未提交', unknown:'待确认', ac:'已 AC'})[p.status] || '待确认';
    const statusColor = p => ({wrong:'orange', unsubmitted:'grey', unknown:'yellow', ac:'green'})[p.status] || 'grey';
    function el(tag, cls, text) {
      const node = document.createElement(tag);
      if (cls) node.className = cls;
      if (text != null) node.textContent = text;
      return node;
    }
    function button(text, icon, cls = 'ui small button') {
      const b = el('button', cls); b.type = 'button';
      if (icon) { const i = el('i', `${icon} icon`); i.setAttribute('aria-hidden','true'); b.append(i); }
      b.append(el('span','',text)); return b;
    }
    function setText(node, value) { if (node && node.textContent !== value) node.textContent = value; }
    function user() {
      const profile = Array.from(document.querySelectorAll('.right.menu a[href^="/u/"]'))
        .find(a => clean(a.textContent) === '我的资料' || clean(a.textContent) === 'My profile');
      const path = profile && new URL(profile.href, location.href).pathname.match(/^\/u\/([^/]+)\/?$/);
      if (path) { try { return decodeURIComponent(path[1]); } catch (_) {} }
      return clean(document.querySelector('.right.menu [class*="_userDropdownTrigger_"]')?.childNodes[0]?.textContent);
    }
    function dbRead(owner) {
      return accessContestNavigationStore('readonly', s => s.get(owner), STORE);
    }
    async function dbMerge(owner, changes) {
      const db = await openContestNavigationDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite'), store = tx.objectStore(STORE);
        const req = store.get(owner); let result;
        req.onsuccess = () => {
          const old = req.result || { key: owner, contests: {}, solved: {} };
          old.contests ||= {}; old.solved ||= {};
          changes(old);
          store.put(old); result = old;
        };
        tx.oncomplete = () => resolve(result);
        tx.onerror = tx.onabort = () => reject(tx.error || new Error('错题缓存写入失败'));
      });
    }
    let state = { contests: {}, solved: {} };
    function apply(record) {
      state = record || { contests: {}, solved: {} };
      records = Object.values(state.contests || {}).flatMap(c => (c.problems || []).map(p => ({
        ...p, contestId:c.contestId, contestTitle:c.title, updatedAt:p.checkedAt || c.updatedAt,
        status: p.status,
      })));
      updateButtons(); if (panel?.open) renderPanel();
    }
    function load(owner) {
      const generation = ++readGeneration; loading = true;
      dbRead(owner).then(record => {
        if (generation !== readGeneration || owner !== account) return;
        loaded = true; apply(record);
      }).catch(error => {
        if (generation !== readGeneration || owner !== account) return;
        notice = `读取失败：${error.message}`; loaded = false;
        if (panel?.open) renderPanel();
      }).finally(() => {
        if (generation === readGeneration) { loading = false; scheduleEnhancement(); }
      });
    }
    function ensureAccount() {
      const next = user();
      if (next !== account) {
        if (activeJob) { activeJob.cancelled = true; }
        account = next; loaded = false; loading = false; records = []; state = {contests:{},solved:{}};
        visit = ''; lastScan = ''; notice = ''; selection.clear(); panel?.close(); ++readGeneration;
        if (account) load(account);
      }
      return !!account;
    }
    function domStatus(row, table) {
      const headers = Array.from(table.querySelectorAll('thead tr:first-child > th'));
      const index = headers.findIndex(h => clean(h.textContent) === '提交');
      const cell = index >= 0 ? row.children[index] : null;
      if (!cell || cell.tagName !== 'TD') return 'unknown';
      const score = clean(cell.textContent);
      // Exact displayed score, not the statistics column or an API result.
      if (score === '100') return 'ac';
      if (score === '') return 'unsubmitted';
      return 'wrong';
    }
    function readContest(route, table) {
      const problems = [], seen = new Set(), ids = cachedContestProblemIds(route.contestId);
      for (const row of table.querySelectorAll('tbody > tr')) {
        const links = Array.from(row.querySelectorAll('a[href]'));
        const match = links.map(a => new URL(a.href, location.href)).find(u => u.origin === location.origin && new RegExp(`^/c/${route.contestId}/p/[1-9]\\d*/?$`).test(u.pathname));
        if (!match) continue;
        const order = Number(match.pathname.split('/')[4]); if (seen.has(order)) continue; seen.add(order);
        const titleLink = links.find(a => new URL(a.href, location.href).pathname === match.pathname);
        const direct = links.map(a => new URL(a.href, location.href)).find(u => u.origin === location.origin && /^\/p\/[1-9]\d*\/?$/.test(u.pathname));
        const id = direct?.pathname.split('/')[2] || ids[String(order)] || '';
        problems.push({order, id:validId(id)?String(id):'', title:clean(titleLink?.textContent), status:domStatus(row,table)});
      }
      const header = document.querySelector('h1.ui.header, #_mainUiContainer_1xint_1 h1, main h1');
      const title = clean(header?.textContent) || `比赛 ${route.contestId}`;
      return { contestId:String(route.contestId), title, problems:problems.sort((a,b)=>a.order-b.order) };
    }
    function mergeSnapshot(old, snapshot) {
      const prev = old.contests[snapshot.contestId];
      const byOrder = new Map((prev?.problems || []).map(p=>[p.order,p]));
      for (const p of snapshot.problems) {
        const before = byOrder.get(p.order);
        const same = before && (!p.id || !before.id || p.id === before.id);
        // Unknown data must never erase a known result, especially across tabs.
        let next = {...(same?before:{}), ...p, id:p.id || (same?before.id:'') || ''};
        if (same && (p.status === 'unknown' || (before.checkedAt || 0) > (p.checkedAt || 0))) {
          next.status = before.status; next.checkedAt = before.checkedAt;
        }
        byOrder.set(p.order,next);
      }
      old.contests[snapshot.contestId] = {...snapshot, problems:[...byOrder.values()].sort((a,b)=>a.order-b.order)};
    }
    async function saveSnapshot(snapshot, owner) {
      const result = await dbMerge(owner, old=>mergeSnapshot(old,snapshot));
      if (owner === account) apply(result);
    }
    async function scan(route, table) {
      if (!account || !loaded || activeJob || !table?.isConnected) return;
      const snap = readContest(route, table);
      if (!snap.problems.length) return;
      // A missing score column is not a valid snapshot. Do not overwrite saved scores.
      if (snap.problems.some(p => p.status === 'unknown')) return;
      const owner = account, job = {owner, cancelled:false};
      activeJob = job;
      const now = Date.now();
      for (const p of snap.problems) p.checkedAt = now;
      snap.updatedAt = now;
      snap.source = 'contest-dom';
      notice = '正在保存页面中的比赛成绩…';
      if (panel?.open) renderPanel();
      try {
        if (job.cancelled || !isFeatureEnabled('wrongbook') || owner !== user() || currentRoute().contestId !== route.contestId) return;
        await saveSnapshot(snap,owner);
        const missing = snap.problems.filter(p => !p.id && isPending(p)).length;
        notice = missing ? `已按页面成绩保存；${missing} 道错题的题库 ID 尚未取得，仍可通过比赛链接打开。` : '本场比赛缓存已更新（仅读取页面成绩）。';
      } catch(error) { notice = `保存失败：${error.message}`; }
      finally {
        if (activeJob === job) activeJob = null;
        if (owner === account) {updateButtons(); if(panel?.open) renderPanel();}
        scheduleEnhancement();
      }
    }
    function ensureStyle() {
      if (document.getElementById('nflsoj-wb-style')) return;
      const s = el('style'); s.id='nflsoj-wb-style'; s.textContent=`
        .nflsoj-wb-list { white-space:nowrap; flex:0 0 auto; margin-left:8px!important; }
        .nflsoj-wb-contest { display:inline-flex!important; align-items:center; justify-content:center; flex:0 0 auto!important; height:38px!important; min-height:38px!important; max-height:38px!important; box-sizing:border-box!important; white-space:nowrap; align-self:center; margin:0 auto 0 8px!important; padding:0 13px!important; border:0; border-radius:8px; font-size:14px; font-weight:600; cursor:pointer; color:#fff; background:#2185d0; }
        .nflsoj-wb-contest:hover { background:#1678c2; }
        .nflsoj-wb-contest i.icon { margin:0 6px 0 0!important; }
        .nflsoj-cp-zip:has(+ .nflsoj-wb-contest) { margin-right:0!important; }
        #nflsoj-wb { width:960px; max-width:calc(100vw - 28px); max-height:calc(100vh - 32px); max-height:calc(100dvh - 32px); margin:auto; padding:0; border:1px solid rgba(128,128,128,.35); border-radius:8px; background:var(--theme-background,#fff); color:inherit; font:inherit; box-shadow:0 12px 48px #0003; overflow:auto; box-sizing:border-box; }
        #nflsoj-wb::backdrop {background:#0007;}
        #nflsoj-wb .wb-head {display:flex;align-items:center;justify-content:space-between;padding:17px 20px;border-bottom:1px solid #8883;gap:10px;}
        #nflsoj-wb h2 {font-weight:600;line-height:1.4;font-size:19px;margin:0;}
        #nflsoj-wb .wb-main {padding:16px 20px 20px;}
        #nflsoj-wb .wb-sub {opacity:.72;font-size:12px;margin-top:4px;}
        #nflsoj-wb .wb-stats {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-bottom:15px;}
        #nflsoj-wb .wb-stat {border:1px solid #8883;border-radius:6px;padding:12px 14px;min-width:0;}
        #nflsoj-wb .wb-stat strong {display:block;font-size:25px;line-height:1.3;font-variant-numeric:tabular-nums;}
        #nflsoj-wb .wb-stat span {font-size:12px;opacity:.75;}
        #nflsoj-wb .wb-toolbar {display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:12px 0;}
        #nflsoj-wb .wb-search {flex:1;min-width:160px;}
        #nflsoj-wb .wb-filter {border:1px solid #8885;border-radius:4px;background:transparent;color:inherit;padding:9px;font:inherit;}
        #nflsoj-wb .wb-scroll {max-height:48vh;overflow:auto;border:1px solid #8883;border-radius:5px;}
        #nflsoj-wb table {margin:0!important;width:100%;min-width:620px;}
        #nflsoj-wb table th {position:sticky;top:0;z-index:1;background:var(--theme-background,#fff);}
        #nflsoj-wb td,#nflsoj-wb th {padding:10px 9px!important;}
        #nflsoj-wb .wb-footer {display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-top:12px;}
        #nflsoj-wb .wb-status {font-size:12px;opacity:.8;min-height:18px;overflow-wrap:anywhere;}
        #nflsoj-wb .wb-empty {padding:34px 12px;text-align:center;opacity:.7;}
        @media(max-width:650px){#nflsoj-wb .wb-main{padding:12px}#nflsoj-wb .wb-head{padding:12px}#nflsoj-wb .wb-stat{padding:8px} .nflsoj-wb-list{margin-left:4px!important;}}
      `; document.head.append(s);
    }
    function updateButtons() {
      for (const b of document.querySelectorAll('.nflsoj-wb-list,.nflsoj-wb-contest')) {
        const id=b.dataset.contestId;
        const count=new Set(records.filter(p=>(!id||p.contestId===id)&&isPending(p)).map(p=>p.id||rowKey(p))).size;
        setText(b.querySelector('span'), `${id?'本场比赛错题':'自动错题本'}${loaded?` (${count})`:''}`);
      }
    }
    function install(route) {
      ensureStyle();
      const list = /^\/c\/?$/.test(location.pathname), contest = route.type==='contest';
      for(const b of document.querySelectorAll('.nflsoj-wb-list,.nflsoj-wb-contest')) {
        if (b.classList.contains('nflsoj-wb-list') ? !list : !contest || b.dataset.contestId!==route.contestId) b.remove();
      }
      if(list && !document.querySelector('.nflsoj-wb-list')) {
        const search=Array.from(document.querySelectorAll('button')).find(b=>clean(b.textContent)==='搜索' && b.parentElement?.querySelector('input[placeholder*="比赛名"]'));
        if(search) {
          const b=button('自动错题本','book',`${search.className} nflsoj-wb-list`); b.removeAttribute('disabled');
          search.after(b); b.addEventListener('click',()=>openPanel('',b));
        }
      }
      if(contest) {
        const table=findContestProblemTable(); if(!table) return;
        const zip=document.querySelector(`.nflsoj-cp-zip[data-contest-id="${route.contestId}"]`);
        const submit=Array.from(document.querySelectorAll('a,button')).find(b=>clean(b.textContent)==='提交记录'&&!b.closest('table'));
        const anchor=zip || submit?.closest('.ui.buttons') || submit;
        if(anchor) {
          let b=document.querySelector('.nflsoj-wb-contest');
          if(!b) {b=button('本场比赛错题','book','nflsoj-wb-contest');b.dataset.contestId=route.contestId;b.addEventListener('click',()=>openPanel(route.contestId,b));}
          if(anchor.nextElementSibling!==b) anchor.after(b);
          if(zip && zip.style.getPropertyValue('margin-right')!=='0px') zip.style.setProperty('margin-right','0px','important');
        }
      }
      updateButtons();
    }
    function openPanel(scope, trigger) {
      ensureStyle(); panelScope=scope; selection.clear();
      if(!panel) buildPanel();
      panelSearch.value='';panelFilter.value='pending';delete panelBody.dataset.view;
      renderPanel();
      if(!panel.open) {panel.addEventListener('close',()=>{if(trigger.isConnected) trigger.focus();},{once:true});panel.showModal();}
    }
    function buildPanel() {
      panel=el('dialog');panel.id='nflsoj-wb';panel.setAttribute('aria-labelledby','nflsoj-wb-title');
      const head=el('div','wb-head'), heading=el('div');const h=el('h2','','自动错题本');h.id='nflsoj-wb-title';heading.append(h,el('div','wb-sub','按比赛保存未满 100 分题目 · 本地缓存 · 不逐题请求'));
      const close=button('关闭','close','ui mini basic button');close.onclick=()=>panel.close();head.append(heading,close);
      const main=el('div','wb-main'), stats=el('div','wb-stats');
      for(const [key,label] of [['pending','未 AC / 未提交'],['contests','已记录比赛'],['unknown','待确认']]) {const box=el('div','wb-stat');const n=el('strong','','0');n.dataset.wbStat=key;box.append(n,el('span','',label));stats.append(box);}
      const toolbar=el('div','wb-toolbar');const searchWrap=el('div','ui left icon input wb-search');panelSearch=el('input');panelSearch.type='search';panelSearch.placeholder='搜索比赛、题目名称、题号或 ID';panelSearch.setAttribute('aria-label','搜索错题');searchWrap.append(panelSearch,el('i','search icon'));
      panelFilter=el('select','wb-filter');panelFilter.setAttribute('aria-label','筛选状态');for(const [v,t] of [['pending','未 AC（含未提交）'],['unknown','待确认'],['all','全部记录'],['ac','已 AC']]) {const o=el('option','',t);o.value=v;panelFilter.append(o);}
      const scopeBtn=button('全部比赛','list','ui small basic button');scopeBtn.id='nflsoj-wb-scope';scopeBtn.onclick=()=>{panelScope='';selection.clear();renderPanel();};
      const refresh=button('读取本场成绩','refresh','ui small basic button');refresh.id='nflsoj-wb-refresh';refresh.onclick=()=>{const route=currentRoute(),table=findContestProblemTable();if(route.type==='contest'&&table) scan(route,table);};
      toolbar.append(searchWrap,panelFilter,scopeBtn,refresh);
      const scroll=el('div','wb-scroll');panelBody=el('div');scroll.append(panelBody);
      const footer=el('div','wb-footer');panelCount=el('span','wb-sub');const actions=el('div','wb-toolbar');
      const copy=button('复制题号','copy','ui small basic button');copy.onclick=()=>copyRows(copy,false);
      const copyLinks=button('复制链接','linkify','ui small basic button');copyLinks.onclick=()=>copyRows(copyLinks,true);
      exportButton=button('导出 ZIP','download','ui small primary button');exportButton.onclick=exportZip;
      actions.append(copy,copyLinks,exportButton);footer.append(panelCount,actions);panelStatus=el('div','wb-status');panelStatus.setAttribute('role','status');
      main.append(stats,toolbar,scroll,footer,panelStatus);panel.append(head,main);document.body.append(panel);
      panelSearch.oninput=panelFilter.onchange=()=>{selection.clear();renderPanel();};
      panel.addEventListener('click',e=>{if(e.target===panel){const r=panel.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)panel.close();}});
    }
    function unique(rows) {return [...new Map(rows.filter(p=>validId(p.id)).map(p=>[p.id,p])).values()];}
    function selectedRows(){return unique(visible.filter(p=>selection.has(rowKey(p))));}
    function updateSelection(){
      const rows=selectedRows(), eligible=visible.filter(p=>validId(p.id));
      setText(panelCount,`显示 ${visible.length} 条 · 已选 ${rows.length} 道（按 ID 去重）`);
      exportButton.disabled=!rows.length;
      const all=panelBody.querySelector('input[data-wb-all]');if(all){all.checked=eligible.length>0&&eligible.every(p=>selection.has(rowKey(p)));all.indeterminate=!all.checked&&eligible.some(p=>selection.has(rowKey(p)));}
    }
    function renderPanel(){
      if(!panel)return;
      const scoped=records.filter(p=>!panelScope||p.contestId===panelScope);
      const title=panelScope ? `本场比赛错题 · ${state.contests?.[panelScope]?.title||`比赛 ${panelScope}`}`:'自动错题本';setText(panel.querySelector('h2'),title);
      setText(panel.querySelector('[data-wb-stat="pending"]'),String(new Set(scoped.filter(isPending).map(p=>p.id||rowKey(p))).size));
      setText(panel.querySelector('[data-wb-stat="contests"]'),String(new Set(scoped.map(p=>p.contestId)).size));
      setText(panel.querySelector('[data-wb-stat="unknown"]'),String(scoped.filter(p=>p.status==='unknown').length));
      panel.querySelector('#nflsoj-wb-scope').hidden=!panelScope;
      const refresh=panel.querySelector('#nflsoj-wb-refresh');refresh.hidden=currentRoute().type!=='contest';refresh.disabled=!!activeJob||!loaded;
      const query=clean(panelSearch.value).toLowerCase(), filter=panelFilter.value;
      visible=scoped.filter(p=>(filter==='all'||(filter==='pending'?isPending(p):p.status===filter))&&(!query||`${p.contestTitle} ${p.title} ${p.id} N${p.id} ${letter(p.order)} ${p.contestId}`.toLowerCase().includes(query))).sort((a,b)=>Number(b.contestId)-Number(a.contestId)||a.order-b.order);
      const keys=new Set(visible.filter(p=>validId(p.id)).map(rowKey));selection=new Set([...selection].filter(k=>keys.has(k)));
      // Initial view selects all eligible rows; filtering starts a fresh selection.
      if(panelBody.dataset.view!==`${panelScope}|${filter}|${query}` || (!panelBody.querySelector('input[data-wb-key]') && keys.size)) {selection=new Set(keys);panelBody.dataset.view=`${panelScope}|${filter}|${query}`;}
      panelBody.replaceChildren();
      if(!visible.length){panelBody.append(el('div','wb-empty',!account?'请先登录 NFLSOJ。':!loaded?'正在读取本地缓存…':filter==='pending'?'暂无已确认的未 AC 题目。请进入比赛自动整理，或查看待确认。':'没有符合条件的记录。'));}
      else {
        const table=el('table','ui very basic compact unstackable table'),thead=el('thead'),tr=el('tr');const check=el('input');check.type='checkbox';check.dataset.wbAll='1';check.setAttribute('aria-label','全选当前列表');check.onchange=()=>{selection=new Set(check.checked?keys:[]);panelBody.querySelectorAll('input[data-wb-key]').forEach(c=>c.checked=selection.has(c.dataset.wbKey));updateSelection();};const th=el('th');th.append(check);tr.append(th);for(const t of ['比赛','题号','题目 ID / 链接','题目名称','状态'])tr.append(el('th','',t));thead.append(tr);table.append(thead);const tbody=el('tbody');
        for(const p of visible){const row=el('tr'),c=el('input');c.type='checkbox';c.dataset.wbKey=rowKey(p);c.disabled=!validId(p.id);c.checked=selection.has(rowKey(p));c.setAttribute('aria-label',`选择 ${p.title||p.id}`);c.onchange=()=>{if(c.checked)selection.add(rowKey(p));else selection.delete(rowKey(p));updateSelection();};const td=el('td');td.append(c);row.append(td);const ct=el('td');const a=el('a','',p.contestTitle);a.href=`/c/${p.contestId}`;a.target='_blank';a.rel='noopener noreferrer';ct.append(a);row.append(ct,el('td','',letter(p.order)));const id=el('td');if(validId(p.id)){const a=el('a','',`N${p.id}`);a.href=linkOf(p.id);a.target='_blank';a.rel='noopener noreferrer';a.title=linkOf(p.id);id.append(a);}else {const a=el('a','','ID 待获取');a.href=`/c/${p.contestId}/p/${p.order}`;a.target='_blank';a.rel='noopener noreferrer';a.title='打开比赛内题目（真实题库 ID 尚未取得）';id.append(a);}row.append(id,el('td','',p.title||'—'));const st=el('td');st.append(el('span',`ui ${statusColor(p)} small label`,statusName(p)));row.append(st);tbody.append(row);}
        table.append(tbody);panelBody.append(table);
      }
      setText(panelStatus,notice||'进入比赛详情页按提交列记录：100 分通过，其余未通过。成绩为上次访问时的页面快照。');updateSelection();
    }
    async function copyRows(b,links){const rows=selectedRows();if(!rows.length){setText(panelStatus,'请先选择至少一道有 ID 的题目。');return;}const value=rows.map(p=>links?linkOf(p.id):p.id).join('\n');try{if(typeof GM_setClipboard==='function')GM_setClipboard(value,'text');else await navigator.clipboard.writeText(value);setText(panelStatus,`已复制 ${rows.length} 道题的${links?'链接':'题号'}。`);}catch(error){setText(panelStatus,`复制失败：${error.message}`);}}
    function exportZip(){const rows=selectedRows();if(!rows.length)return;try{
      const md=['# NFLSOJ 错题本','',`导出时间：${new Date().toLocaleString()}`,'','| 比赛 | 题号 | 题目 ID | 题目 | 状态 |','| --- | --- | --- | --- | --- |',...rows.map(p=>`| ${p.contestTitle.replace(/\|/g,'\\|')} | ${letter(p.order)} | [N${p.id}](${linkOf(p.id)}) | ${p.title.replace(/\|/g,'\\|')} | ${statusName(p)} |`) ].join('\n');
      const entries=[{name:'README.md',content:md},{name:'problem_ids.txt',content:rows.map(p=>p.id).join('\n')+'\n'},{name:'links.txt',content:rows.map(p=>linkOf(p.id)).join('\n')+'\n'},{name:'wrongbook.json',content:JSON.stringify(rows.map(p=>({...p,url:linkOf(p.id)})),null,2)},...rows.flatMap(p=>[{name:`N${p.id}.cpp`,content:CONTEST_CPP_TEMPLATE},{name:`N${p.id}.md`,content:`# N${p.id} ${p.title}\n\n题目链接：${linkOf(p.id)}\n\n## 错误原因\n\n## 正解思路\n\n## 复盘记录\n`}])];
      const url=URL.createObjectURL(createContestZip(entries)),a=el('a');a.href=url;a.download=`NFLSOJ_错题本_${panelScope||'全部'}_${new Date().toISOString().slice(0,10)}.zip`;a.style.display='none';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);setText(panelStatus,`已生成 ${rows.length} 道题的 ZIP。`);
    }catch(error){setText(panelStatus,`导出失败：${error.message}`);}}
    function enhance(route){
      if(!isFeatureEnabled('wrongbook')){document.querySelectorAll('.nflsoj-wb-list,.nflsoj-wb-contest').forEach(b=>b.remove());panel?.close();if(activeJob){activeJob.cancelled=true;}document.querySelectorAll('.nflsoj-cp-zip').forEach(b=>{if(b.style.getPropertyValue('margin-right')==='0px')b.style.setProperty('margin-right','auto','important');});visit='';lastScan='';return;}
      const hasUser=ensureAccount(); install(route);
      const key=route.type==='contest'?route.contestId:'';
      if(key!==visit){visit=key;lastScan='';if(activeJob){activeJob.cancelled=true;}}
      if(!hasUser||!loaded||!key||activeJob)return;
      const table=findContestProblemTable();if(!table)return;
      const snap=readContest(route,table);if(!snap.problems.length)return;
      // Ignore DOM from the previous route. No new network calls on ordinary DOM mutations.
      const signature=JSON.stringify(snap.problems.map(p=>[p.order,p.id,p.status]));
      if(signature===lastScan)return;
      lastScan=signature;scan(route,table);
    }
    return {enhance, domStatus, readContest, mergeSnapshot};
  })();

  // ── SPA route lifecycle ───────────────────────────────────────────────────
  function currentRoute() {
    const path = location.pathname;
    let match = path.match(/^\/c\/(\d+)\/p\/(\d+)\/?$/);
    if (match) return { type: 'contestProblem', contestId: match[1], displayOrder: match[2] };
    match = path.match(/^\/c\/(\d+)\/?$/);
    if (match) return { type: 'contest', contestId: match[1] };
    match = path.match(/^\/p\/(\d+)\/?$/);
    if (match) return { type: 'problem', problemId: match[1] };
    match = path.match(/^\/c\/(\d+)\/standings\/?$/);
    if (match) return { type: 'standings', contestId: match[1] };
    match = path.match(/^\/p\/(\d+)\/statistics\/[^/]+\/?$/);
    if (match) return { type: 'statistics', problemId: match[1] };
    match = path.match(/^\/(?:c\/(\d+)\/)?s\/(\d+)\/?$/);
    if (match) return { type: 'submission', contestId: match[1], submissionId: match[2] };
    match = path.match(/^\/d\/(\d+)\/?$/);
    if (match) return { type: 'discussion', discussionId: match[1] };
    return { type: 'other' };
  }

  function enhanceCurrentPage() {
    if (!preferencesLoaded) return;
    // Run the video module independently so its UI cannot interrupt other enhancements.
    try {
      videoDownloader.enhanceCurrentPage(isFeatureEnabled('videoDownload'));
    } catch (error) {
      console.error('[NFLSOJ-Video] enhancement failed:', error);
    }
    const route = currentRoute();
    log('enhance route:', route);
    try { wrongbook.enhance(route); } catch (error) { log('wrongbook enhancement failed:', error); }
    insertSettingsButtons();
    for (const { key, selector } of SCRIPT_FEATURES) {
      if (!isFeatureEnabled(key) && selector) {
        document.querySelectorAll(selector).forEach(element => element.remove());
      }
    }
    if (!isFeatureEnabled('ranklistProfiles') || route.type !== 'standings') restoreRanklist();
    else {
      for (const element of ranklistOriginalElements.keys()) {
        if (!element.isConnected) ranklistOriginalElements.delete(element);
      }
    }
    enhanceContestProblemSwitcher(route);
    enhanceContestProblemTitle(route);
    if (!scriptPreferences.enabled) return;
    if (isFeatureEnabled('copyKnowledge')) insertKnowledgeCopyButtons();
    if (route.type === 'problem' || route.type === 'contestProblem') {
      if (isFeatureEnabled('copyProblem')) insertProblemCopyButton(route);
    }
    else if (route.type === 'contest') {
      rememberContestProblemCount(route);
      if (isFeatureEnabled('copyDescription')) insertContestDescriptionCopyButton(route);
      if (isFeatureEnabled('problemIds') || isFeatureEnabled('contestArchive') || isFeatureEnabled('wrongbook')) enhanceContestProblemList(route);
    }
    else if (route.type === 'standings') {
      if (isFeatureEnabled('ranklistProfiles')) enhanceRanklist();
    }
    else if (route.type === 'statistics') insertStatisticsCopyButtons(route);
    else if (route.type === 'submission' && isFeatureEnabled('copyCode')) insertSubmissionCopyButton(route);
    else if (route.type === 'discussion' && isFeatureEnabled('copyDiscussion')) insertDiscussionCopyButton(route);
  }

  let enhancementScheduled = false;
  function scheduleEnhancement() {
    if (enhancementScheduled) return;
    enhancementScheduled = true;
    setTimeout(() => {
      enhancementScheduled = false;
      enhanceCurrentPage();
    }, 80);
  }

  ready(async () => {
    await loadScriptPreferences();
    enhanceCurrentPage();
    window.addEventListener('resize', scrollToActiveContestProblem);
    new MutationObserver(scheduleEnhancement).observe(document.documentElement, {
      childList: true,
      characterData: true,
      subtree: true,
    });

    let lastHref = location.href;
    setInterval(() => {
      if (location.href === lastHref) return;
      lastHref = location.href;
      scheduleEnhancement();
    }, 500);
  });
})();
