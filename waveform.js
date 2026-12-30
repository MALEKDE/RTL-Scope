function createVCDIndexer() {
  const path = [], signals = new Map(), events = new Map(), suffixes = new Map();
  let tick = 0, end = 0, timescale = 'ticks', declarations = true;
  let remainder = '', directive, vector;
  function token(word) {
    if (directive) {
      if (word !== '$end') { if (directive.tokens.length < 32) directive.tokens.push(word); return; }
      const {name,tokens:args} = directive;
      directive = undefined;
      if (name === '$scope') path.push(args[1]);
      else if (name === '$upscope') path.pop();
      else if (name === '$timescale') timescale = args.join(' ');
      else if (name === '$enddefinitions') declarations = false;
      else if (name === '$var' && args.length >= 4) {
        const name = [...path,args[3]].join('.');
        signals.set(name,args[2]);
        if (!events.has(args[2])) events.set(args[2],[]);
        for (let index = name.indexOf('.'); index >= 0; index = name.indexOf('.',index+1)) {
          const suffix = name.slice(index+1);
          if (!suffixes.has(suffix)) suffixes.set(suffix,new Set());
          suffixes.get(suffix).add(name);
        }
      }
      return;
    }
    if (vector !== undefined) {
      const value = vector;
      vector = undefined;
      record(word,value);
      return;
    }
    if (word.startsWith('$')) {
      if (!['$dumpvars','$dumpall','$dumpon','$dumpoff','$end'].includes(word))
        directive = {name:word,tokens:[]};
    } else if (!declarations) {
      if (word.startsWith('#')) {
        const value = Number(word.slice(1));
        if (!Number.isSafeInteger(value) || value < tick) throw Error('Unsupported or non-monotonic VCD timestamp.');
        tick = end = value;
      } else if (/^[bBrRsS]/.test(word)) vector = word.slice(1).toLowerCase();
      else if (/^[01xXzZ]/.test(word)) record(word.slice(1),word[0].toLowerCase());
    }
  }
  function record(id,value) {
    const transitions = events.get(id);
    if (!transitions) return;
    if (transitions.at(-1)?.[0] === tick) {
      transitions[transitions.length-1] = [tick,value];
      if (transitions.at(-2)?.[1] === value) transitions.pop();
    } else if (transitions.at(-1)?.[1] !== value) transitions.push([tick,value]);
  }
  return {
    append(source) {
      const chunk = remainder + source;
      let boundary = chunk.length;
      while (boundary && !/\s/.test(chunk[boundary - 1])) boundary--;
      remainder = chunk.slice(boundary);
      if (remainder.length > 4_000_000) throw Error('VCD contains an oversized token.');
      const body = chunk.slice(0,boundary);
      for (const match of body.matchAll(/\S+/g)) token(match[0]);
    },
    finish() {
      if (remainder) token(remainder);
      if (directive || vector !== undefined) throw Error('The VCD ended in an incomplete directive or value.');
      if (declarations || !signals.size) throw Error('No declared signals were found in this VCD.');
      return {signals,events,suffixes,end,timescale};
    }
  };
}

function parseVCD(source) {
  const indexer = createVCDIndexer();
  indexer.append(source);
  return indexer.finish();
}

let waveform, selectedWavePath, waveImporter, wavePendingPath;
let waveBindings = new Map(), waveRoots = new Map();

function beginWaveform() {
  waveImporter = createVCDIndexer();
  byId('waveLoad').disabled = true;
  status('Indexing waveform…');
}

function appendWaveform(chunk, percent) {
  waveImporter.append(chunk);
  status('Indexing waveform… ' + percent + '%');
}

function finishWaveform(name) {
  waveform = waveImporter.finish();
  waveImporter = undefined;
  waveBindings.clear();
  waveRoots.clear();
  wavePendingPath = undefined;
  const list = byId('waveSignal');
  const paths = [...waveform.signals.keys()].sort();
  list.replaceChildren(...paths.slice(0,2000).map(path => new Option(path)));
  selectedWavePath = paths[0];
  byId('waveTick').value = '0';
  byId('waveTick').max = String(waveform.end);
  byId('waveName').textContent = name + ' · ' + paths.length + ' signals';
  byId('waveLoad').disabled = false;
  byId('waveOpen').disabled = byId('wireValues').disabled = false;
  status(name + ' indexed · ' + paths.length + ' signals');
  openWaveform();
}

function abortWaveform() {
  waveImporter = undefined;
  byId('waveLoad').disabled = false;
}

function transitionAfter(transitions, tick) {
  let low = 0, high = transitions.length;
  while (low < high) {
    const middle = (low+high) >>> 1;
    if (transitions[middle][0] > tick) high = middle;
    else low = middle+1;
  }
  return low;
}

function vcdCandidates(path) {
  if (!waveform) return [];
  if (waveform.signals.has(path)) return [path];
  const exactSuffix = [...(waveform.suffixes.get(path) || [])];
  if (exactSuffix.length) return exactSuffix.sort();
  const boundary = path.indexOf('.');
  if (boundary < 0) return [];
  const root = path.slice(0,boundary);
  const relative = path.slice(boundary+1);
  const bound = waveRoots.get(root);
  if (bound && waveform.signals.has(bound + '.' + relative)) return [bound + '.' + relative];
  return [...(waveform.suffixes.get(relative) || [])].sort();
}

function valueOnPath(path, tick) {
  const candidates = vcdCandidates(path);
  const binding = waveBindings.get(path) || (candidates.length === 1 ? candidates[0] : null);
  if (!binding) return null;
  const history = waveform.events.get(waveform.signals.get(binding));
  return history[transitionAfter(history,tick)-1]?.[1] ?? 'unknown';
}

function openWaveform() {
  if (!waveform) return;
  if (!byId('waveDialog').open) byId('waveDialog').showModal();
  renderWaveform();
}

function selectWavePath(path) {
  selectedWavePath = path;
  const picker = byId('waveSignal');
  if (![...picker.options].some(option => option.value === path)) picker.add(new Option(path));
  picker.value = path;
  openWaveform();
}

function openPortWaveform(path) {
  if (!waveform) return;
  const candidates = vcdCandidates(path);
  const found = waveBindings.get(path) || (candidates.length === 1 ? candidates[0] : null);
  if (!found && !candidates.length) { status('No VCD signal matches ' + path); return; }
  byId('signalInspector').close();
  if (found) { selectWavePath(found); return; }
  wavePendingPath = path;
  byId('waveMatchTitle').textContent = 'Match ' + path;
  byId('waveMatch').replaceChildren(...candidates.map(name => new Option(name)));
  byId('waveMatchDialog').showModal();
}

function refreshWireValues() {
  if (typeof updateWaveLabels === 'function') updateWaveLabels();
}

function renderWaveform() {
  selectedWavePath = byId('waveSignal').value || selectedWavePath;
  const transitions = waveform.events.get(waveform.signals.get(selectedWavePath)) || [];
  const tick = Number(byId('waveTick').value);
  const high = transitionAfter(transitions,tick);
  const current = transitions[high-1];
  byId('waveSummary').textContent = 'Tick ' + tick + ' · timescale ' + waveform.timescale + ' · value ' + (current?.[1] ?? 'unknown');
  const previous = current && current[0] === tick ? high-2 : high-1;
  byId('wavePrevious').disabled = previous < 0;
  byId('waveNext').disabled = high >= transitions.length;
  byId('wavePrevious').onclick = () => { byId('waveTick').value = String(transitions[previous][0]); renderWaveform(); };
  byId('waveNext').onclick = () => { byId('waveTick').value = String(transitions[high][0]); renderWaveform(); };
  const start = Math.max(0,high-10);
  byId('waveLog').textContent = transitions.slice(start,start+20).map(([time,state],index) =>
    (start+index === high-1 ? '▶ ' : '  ') + String(time).padStart(12) + '  ' + state).join('\n') ||
    'No transitions recorded for this signal.';
  refreshWireValues();
}
byId('chooseWaveMatch').onclick = () => {
  const selected = byId('waveMatch').value;
  if (!wavePendingPath || !selected) return;
  waveBindings.set(wavePendingPath,selected);
  const boundary = wavePendingPath.indexOf('.');
  const relative = wavePendingPath.slice(boundary+1);
  if (boundary >= 0 && selected.endsWith('.' + relative)) {
    waveRoots.set(wavePendingPath.slice(0,boundary), selected.slice(0,-relative.length-1));
  }
  wavePendingPath = undefined;
  byId('waveMatchDialog').close();
  selectWavePath(selected);
};
byId('wireValues').onchange = refreshWireValues;
byId('waveSignal').onchange = renderWaveform;
byId('waveTick').oninput = renderWaveform;
byId('waveOpen').onclick = openWaveform;
byId('waveLoad').onclick = () => post('loadVCD');
