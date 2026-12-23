// On-device receipt reader. Everything runs in the browser with the files in this folder:
// no server, no API, no key. The photo never leaves the phone to be read.
// Rule for everything here: when in doubt, return nothing. Never guess a character.
(function(){
  'use strict';
  const BASE = new URL('.', document.currentScript.src).href;
  const MONTHS = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];

  // ---------------------------------------------------------------- text -> fields
  const validDate = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return y >= 2020 && y <= 2099 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d; };

  // "09 Nov 2026 at 2:48 PM", "Nov 07, 2026 04:00 PM", "Nov 07, 2026 | 04:50 PM",
  // "Nov 7, 2026 9:10PM", "Thursday, Oct 29 2026; 11:59:05 AM (GMT+8)"
  function findDate(text){
    const mon = '(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?';
    const time = '(?:\\s*(?:at|[|;,Il])?\\s*(\\d{1,2}):(\\d{2})(?::\\d{2})?\\s*([AP])\\.?M)?';
    let m = new RegExp('(?<!\\d)(\\d{1,2})\\s+' + mon + '\\s+(20\\d{2})' + time, 'i').exec(text), d, mo, y, rest;
    if(m){ d = +m[1]; mo = m[2]; y = +m[3]; rest = m.slice(4); }
    else{
      m = new RegExp(mon + '\\s+(\\d{1,2})\\s*[,.]?\\s*(20\\d{2})' + time, 'i').exec(text);
      if(!m) return null;
      mo = m[1]; d = +m[2]; y = +m[3]; rest = m.slice(4);
    }
    mo = MONTHS.indexOf(mo.slice(0, 3).toLowerCase()) + 1;
    if(!validDate(y, mo, d)) return null;
    const out = {y, m: mo, d, hh: null, mm: null};
    if(rest[0] !== undefined){
      const h = +rest[0], mi = +rest[1];
      if(h >= 1 && h <= 12 && mi < 60){ out.hh = (h % 12) + (rest[2].toUpperCase() === 'P' ? 12 : 0); out.mm = mi; }
    }
    return out;
  }

  // Drops one or two stray non-digit marks left after the number by a border, icon or background.
  const trim = s => s.replace(/(\s+[^\d\s]{1,2})+\s*$/, '');

  // The text after a label: the rest of that line, or the next line that has something on it.
  function after(lines, label, skip){
    for(let i = 0; i < lines.length; i++){
      const m = label.exec(lines[i]);
      if(!m || (skip && skip.test(lines[i]))) continue;
      const rest = lines[i].slice(m.index + m[0].length).replace(/^[\s.:#|]+/, '');
      if(rest) return rest;
      for(let j = i + 1; j < lines.length && j <= i + 2; j++) if(lines[j].trim()) return lines[j].trim();
      return '';
    }
    return null;
  }

  // Every wording banks and apps use for the reference number: Reference No., Reference Number, Reference Code,
  // Ref No., Ref. No., Transaction No., Transaction Number, Transaction Ref. No. Invoice, confirmation and trace numbers do not match.
  const REF_LABEL = /\b(?:transaction|txn|reference|ref)\b\.?\s*(?:ref(?:erence)?\b\.?\s*)?(?:n[o0]\b\.?|number|code|#)/i;

  function guessBank(text){
    if(/sent\s+(?:via\s+)?gcash|gcash\s+inbox/i.test(text)) return 'GCash';
    if(/sent\s+gcash|gcash/i.test(text) && !/gotyme|unionbank|bdo/i.test(text)) return 'GCash';
    if(/go\s?tyme|trace\s*id/i.test(text)) return 'GoTyme';
    if(/BN\s?-\s?\d{6}|bdo\s*(savings|pay|\)\s*pay)/i.test(text)) return 'BDO';
    if(/union\s?bank|instapay\s+reference|\bUB\d{5,}/i.test(text)) return 'UnionBank';
    if(/sent\s+via\s+bpi|transaction\s+ref|confirmation\s+no/i.test(text)) return 'BPI';
    return null;
  }

  // Returns {ref} when it passes the bank's rule, {wrong: true} when something was read that fails it, {} when nothing was found.
  function findRef(bank, lines, text, date){
    const ymd = date ? String(date.y) + String(date.m).padStart(2, '0') + String(date.d).padStart(2, '0') : null;
    if(bank === 'GoTyme'){
      const raw = after(lines, REF_LABEL);
      if(raw === null) return {};
      // OCR often reads the ITO prefix as 1TO, 1T0 or lTO. Only the prefix is normalised.
      const m = /^[Il1|]T[O0](\d+)$/i.exec(trim(raw).replace(/\s+/g, ''));
      if(!m || m[1].length !== 15) return {wrong: true};
      const ref = 'ITO' + m[1], trace = /trace\s*id\D{0,6}(\d{6})(?!\d)/i.exec(text), e = m[1].slice(0, 6);
      if(!trace || !ref.endsWith(trace[1])) return {wrong: true};
      if(!validDate(2000 + +e.slice(0, 2), +e.slice(2, 4), +e.slice(4, 6))) return {wrong: true};
      if(ymd && ymd.slice(2) !== e) return {wrong: true};
      return {ref};
    }
    if(bank === 'BDO'){
      const raw = after(lines, REF_LABEL);
      if(raw === null) return {};
      const m = /^BN-(\d{8})-(\d{8})$/.exec(trim(raw).replace(/\s+/g, '').replace(/[–—]/g, '-').toUpperCase());
      if(!m || !validDate(+m[1].slice(0, 4), +m[1].slice(4, 6), +m[1].slice(6))) return {wrong: true};
      if(ymd && ymd !== m[1]) return {wrong: true};
      return {ref: m[0]};
    }
    if(bank === 'BPI'){
      const raw = after(lines, REF_LABEL);
      if(raw === null) return {};
      const d = trim(raw).replace(/\s+/g, '');
      return /^\d{15}$/.test(d) ? {ref: d} : {wrong: true};
    }
    if(bank === 'UnionBank'){
      const raw = after(lines, REF_LABEL, /insta\s*pay/i);
      if(raw !== null){
        const d = trim(raw).replace(/\s+/g, '').toUpperCase();
        return /^UB\d{6,}$/.test(d) ? {ref: d} : {wrong: true};
      }
      if(/\bUB\s?\d/i.test(text)) return {wrong: true};
      const ip = after(lines, /insta\s*pay\s+reference\s*number/i);
      if(ip === null) return {};
      return /^\d{6}$/.test(ip.trim()) ? {ref: ip.trim(), instapayOnly: true} : {wrong: true};
    }
    if(bank === 'GCash'){
      const raw = after(lines, REF_LABEL);
      if(raw === null) return {};
      // 13 digits, either in one piece or grouped 4-3-6. Anything after it (the copy icon) is ignored.
      const t = raw.trim().split(/\s+/);
      if(/^\d{13}$/.test(t[0])) return {ref: t[0]};
      if(/^\d{4}$/.test(t[0]) && /^\d{3}$/.test(t[1]) && /^\d{6}$/.test(t[2])) return {ref: t[0] + t[1] + t[2]};
      return {wrong: true};
    }
    return {};
  }

  // Money has to carry its own sign (PHP, the peso sign or what OCR makes of it, or GCash's minus).
  // Without that, a peso sign misread as a digit would turn 12,500 into 212,500.
  const MONEY = /(?:PHP|₱|P|\$|£|€|#|-)\s?(\d{1,3}(?:,\d{3})*\.\d{2}|\d+\.\d{2})(?![\d,.])/i;
  const money = s => { const m = MONEY.exec(s || ''); return m ? parseFloat(m[1].replace(/,/g, '')) : null; };

  function findAmount(bank, lines, text){
    const AMOUNT_LABEL = /^\W*(?:(?:payment|transfer|transaction|sent)\s+)?amount\b/i;
    const labelled = money(after(lines, AMOUNT_LABEL));
    // Amount, fee and total printed on the receipt vouch for each other (11,500.00 + 10.00 = 11,510.00), so the amount
    // is accepted even when its own line carries no peso sign.
    const plain = s => { const m = /(?<![\d,.])(\d{1,3}(?:,\d{3})*\.\d{2}|\d+\.\d{2})(?![\d,.])/.exec(s || ''); return m ? parseFloat(m[1].replace(/,/g, '')) : null; };
    const pa = plain(after(lines, AMOUNT_LABEL)), pf = plain(after(lines, /\bfee\b/i)), pt = plain(after(lines, /^\W*total\b/i));
    if(pa !== null && pa > 0 && pf !== null && pt !== null && Math.abs(pa + pf - pt) < 0.001) return {amount: pa};
    if(bank === 'GCash'){
      // Sending GCash to a bank shows one total that can include the transfer fee, and the fee is not printed.
      if(/sent\s+gcash\s+to\s+(?!gcash)/i.test(text)) return {amount: null, total: labelled};
      return {amount: labelled};
    }
    const totalLine = after(lines, /^\W*total\b/i), fee = money(after(lines, /\bfee\b/i)), total = money(totalLine);
    if(labelled !== null && total !== null && Math.abs(total - (fee || 0) - labelled) > 0.001) return {amount: null};
    return {amount: labelled};
  }

  function parse(text){
    const lines = String(text).split('\n').map(s => s.trim()).filter(Boolean);
    const bank = guessBank(text), date = findDate(text);
    return Object.assign({bank, date}, findRef(bank, lines, text, date), findAmount(bank, lines, text));
  }

  // Several reads of the same photo. A value is used only if at least two reads give it and none gives a different one.
  function combine(reads){
    const agreed = get => {
      const found = reads.map(get).filter(v => v !== null && v !== undefined).map(v => JSON.stringify(v));
      return found.length >= 2 && found.every(v => v === found[0]) ? JSON.parse(found[0]) : null;
    };
    const ref = agreed(r => r.ref ? [r.bank, r.ref] : null);
    const out = {bank: ref ? ref[0] : (reads.find(r => r.bank) || {}).bank || null, ref: ref ? ref[1] : null, refStatus: 'missing',
      date: agreed(r => r.date), amount: agreed(r => r.amount), total: agreed(r => r.total), instapayOnly: false};
    if(ref){ out.refStatus = 'ok'; out.instapayOnly = reads.some(r => r.instapayOnly); }
    else if(reads.some(r => r.ref || r.wrong)) out.refStatus = 'wrong';
    return out;
  }

  // ---------------------------------------------------------------- image -> text
  function loadImage(blob){
    return new Promise((ok, no) => {
      const url = URL.createObjectURL(blob), img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); ok(img); };
      img.onerror = () => { URL.revokeObjectURL(url); no(new Error('decode')); };
      img.src = url;
    });
  }
  // Grayscale at a set width, optionally with more contrast.
  function prepare(img, width, contrast){
    let sc = width / img.naturalWidth;
    sc = Math.min(sc, 4200 / img.naturalHeight);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * sc)); c.height = Math.max(1, Math.round(img.naturalHeight * sc));
    const x = c.getContext('2d', {willReadFrequently: true});
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, c.width, c.height);
    const d = x.getImageData(0, 0, c.width, c.height), p = d.data;
    for(let i = 0; i < p.length; i += 4){
      let g = .299 * p[i] + .587 * p[i + 1] + .114 * p[i + 2];
      if(contrast) g = (g - 160) * contrast + 160;      // the canvas clamps to 0-255
      p[i] = p[i + 1] = p[i + 2] = g;
    }
    x.putImageData(d, 0, 0);
    return c;
  }

  let libraryLoading = null, workerPromise = null;
  function loadLibrary(){
    if(window.Tesseract) return Promise.resolve();
    if(!libraryLoading) libraryLoading = new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = BASE + 'tesseract.min.js';
      s.onload = ok;
      s.onerror = () => { libraryLoading = null; s.remove(); no(new Error('load')); };
      document.head.appendChild(s);
    });
    return libraryLoading;
  }
  function getWorker(){
    if(!workerPromise){
      workerPromise = loadLibrary().then(() => window.Tesseract.createWorker('eng', 1, {
        workerPath: BASE + 'worker.min.js', corePath: BASE.replace(/\/$/, ''), langPath: BASE.replace(/\/$/, ''), workerBlobURL: false,
        errorHandler: () => {}
      }));
      workerPromise.catch(() => { workerPromise = null; });
    }
    return workerPromise;
  }
  // Shuts a slow reader down. The library breaks if it is shut down in the middle of a pass, so wait for that
  // pass to end (or 15 seconds if it is stuck). The next photo gets a fresh reader straight away.
  function stop(step){
    const w = workerPromise; workerPromise = null;
    if(!w) return;
    Promise.race([Promise.resolve(step).catch(() => {}), new Promise(ok => setTimeout(ok, 15000))])
      .then(() => w).then(x => x.terminate()).catch(() => {});
  }

  // Chosen by testing on real receipts: two plain reads as one block of text, one higher-contrast read with automatic layout.
  const PASSES = [{width: 1320, layout: '6'}, {width: 1500, layout: '6'}, {width: 1800, layout: '3', contrast: 1.6}];
  async function run(blob, job){
    const img = await loadImage(blob);
    const worker = await getWorker();
    const reads = [];
    for(const v of PASSES){
      if(job.cancelled) break;                        // timed out: the worker is gone
      await worker.setParameters({tessedit_pageseg_mode: v.layout});
      if(job.cancelled) break;
      job.step = worker.recognize(prepare(img, v.width, v.contrast));
      reads.push(parse((await job.step).data.text));
    }
    return combine(reads);
  }
  // Gives up after `ms`, including the first-time download of the reader.
  function read(blob, ms){
    let timer;
    const job = {cancelled: false};
    const limit = new Promise((ok, no) => { timer = setTimeout(() => { job.cancelled = true; stop(job.step); no(new Error('timeout')); }, ms || 20000); });
    return Promise.race([run(blob, job), limit]).finally(() => clearTimeout(timer));
  }

  window.ReceiptOCR = {read, parse, combine, prepare};
})();
