// Icarus -N adapter. Keep the schema in sync with Sources/Compiler.swift and Operations.swift.
'use strict';
const declaration = /^    (?:wire|reg|tri|uwire|wand|wor|tri0|tri1|supply0|supply1)[^:]*: (\S+) unpacked dims=(\d+) pin_count=(\d+) (?:\(local\) )?(?:(input|output|inout) )?(.*)/;

function parseScopes(lines) {
  const scopes = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const mod = line.match(/^(\S+) (\S+) <([^>]+)> .* children,/);
    const other = !mod && line.match(/^(\S+) (.+?) \d+ children,/);
    if (mod || other) {
      scopes.push({path:(mod || other)[1], type:mod ? mod[3] : other[2],
        instance:mod?.[2] === 'module', signals:[]});
      continue;
    }
    const scope = scopes.at(-1), decl = line.match(declaration);
    if (!scope || !decl) continue;
    const [,name,dims,count,direction='',info] = decl;
    const bounds = info.match(/\[(-?\d+):(-?\d+)\]/);
    const width = Number(info.match(/vector_width=(\d+)/)?.[1] || 0);
    const unsupported = dims !== '0' || count !== '1' || !width;
    const raw = unsupported ? undefined : lines[i+1]?.match(/^        \[0\]: ((?:0x)?[a-fA-F0-9]+)(?: |$)/)?.[1];
    if (!raw && !direction) continue;
    const issue = unsupported ? 'unsupported-port-shape' : info.includes('pins_are_virtual') ?
      'virtual-port' : raw ? undefined : 'unattached-port';
    scope.signals.push({name,direction,width,net:raw || 'unattached:'+scope.path+'.'+name,issue,
      range:bounds ? {left:+bounds[1],right:+bounds[2]} : undefined});
  }
  return scopes;
}

function operation(line) {
  const explicit = line.match(/\bscope=(\S+)/)?.[1];
  let match;
  if (/^(posedge|negedge|anyedge|edge)\s+->\s+\S+;\s*$/.test(line)) return null;
  const cell = (type,cellName,adapter,issue) => ({type,cellName,adapter,issue,explicit,signals:[]});
  if ((match = line.match(/^constant ([^:]+): (\S+)/))) return cell(match[1],match[2],true);
  if ((match = line.match(/^NetPartSelect\((VP|PV)\): (\S+) .* off=(\d+) wid=(\d+)/))) {
    const sliceOffset = +match[3], sliceWidth = +match[4];
    if (sliceWidth && Number.isSafeInteger(sliceOffset+sliceWidth)) {
      const name = (match[1] === 'VP' ? 'Slice' : 'Insert')+' ['+(sliceOffset+sliceWidth-1)+':'+sliceOffset+']';
      return {...cell(name,match[2],true),sliceOffset,sliceWidth};
    }
  }
  if ((match = line.match(/^NetConcat8?: (\S+)/))) return cell('Concatenate',match[1],true);
  if ((match = line.match(/^logic: (\S+) .*\s(\S+) scope=/)))
    return cell(match[1].toUpperCase(),match[2],/^bufz?$/i.test(match[1]));
  const [,type,name] = line.match(/^([^:]+): (\S+)/) || [null,line.replace(/0x[0-9a-f]+/gi,'<address>'),'Unparsed construct'];
  const known = ['NetAddSub','NetMux','NetCompare','NetShift','NetMult','NetDivide','NetModulo','NetPow','NetSignExtend','NetBUFZ']
    .some(k => type === k || type.includes('('+k+')') || type.startsWith('LPM_COMPARE ('+k+' '));
  return cell(type,name,type === 'NetBUFZ',known ? undefined : 'unsupported-operation');
}

function parseNetlist(text,top) {
  const [prefix,nodes] = text.replace(/\r\n/g,'\n').split('\nELABORATED NODES:\n');
  const scopes = parseScopes((prefix.split('SCOPES:\n')[1] || '').split('\n'));
  const paths = new Set(scopes.filter(s => s.instance).map(s => s.path));
  if (!paths.has(top) || nodes === undefined) throw Error('Unsupported Icarus netlist for '+top);
  const enclosing = path => {
    while (!paths.has(path) && path.includes('.')) path = path.slice(0,path.lastIndexOf('.'));
    return path;
  };
  const drivers = new Map(), loads = new Map(), widths = new Map();
  function record(table,net,owner,weight) {
    if (!paths.has(owner)) return;
    if (!table.has(net)) table.set(net,new Map());
    const scores = table.get(net);
    scores.set(owner,Math.max(scores.get(owner) || 0,weight));
  }
  for (const s of scopes) {
    const parent = enclosing(s.path.replace(/\.[^.]+$/,''));
    const local = s.instance ? s.path : parent;
    for (const {net,direction,width} of s.signals) {
      widths.set(net,Math.max(widths.get(net) || 0,width));
      if (direction !== 'input') record(drivers,net,local,4);
      record(loads,net,local,direction === 'output' ? 1 : 4);
      if (parent === local) continue;
      if (['input','inout'].includes(direction)) record(drivers,net,parent,3);
      if (['output','inout'].includes(direction)) record(loads,net,parent,3);
    }
  }
  const [logic,processes=''] = nodes.split('\nELABORATED PROCESSES:\n');
  const cells = [];
  let current;
  for (const line of logic.split('\n')) {
    if (!line) continue;
    if (!line.startsWith(' ')) {
      current = line === 'ELABORATED BRANCHES:' ? null : operation(line);
      if (line !== 'ELABORATED BRANCHES:') cells.push(current);
      continue;
    }
    const pin = line.match(/^\s+\d+\s+(\S+)\s+([IOPp])\s+\([^)]*\): ((?:0x)?[0-9a-fA-F]+) /);
    if (pin && current) current.signals.push({name:pin[1],net:pin[3],width:widths.get(pin[3]) || 0,
      direction:({O:'output',I:'input',P:'inout'})[pin[2].toUpperCase()]});
  }
  cells.forEach((item,index) => {
    if (!item) return;
    const {explicit,...cell} = item;
    let owner = explicit && enclosing(explicit);
    if (!explicit) {
      const scores = new Map();
      for (const pin of cell.signals) {
        const table = pin.direction === 'output' ? drivers : loads;
        for (const [path,weight] of table.get(pin.net) || []) scores.set(path,(scores.get(path) || 0)+weight);
      }
      const [first,next] = [...scores].sort((a,b) => b[1]-a[1]);
      if (first && first[1] !== next?.[1]) owner = first[0];
    }
    if (!paths.has(owner)) {
      owner = top;
      cell.issue ||= 'unresolved-operation-scope';
    }
    scopes.push({...cell,instance:false,owner,path:owner+'.__rtl_scope_cell_'+index});
  });
  processes.split('\n').forEach((line,index) => {
    const m = line.match(/^(always\w*|initial|final)\s+\/\* .* in (\S+) \*\//);
    if (!m) return;
    const owner = enclosing(m[2]);
    scopes.push({path:owner+'.__rtl_process_'+index,type:m[1],signals:[],instance:false,owner,issue:'procedural-connectivity'});
  });
  return scopes;
}
module.exports = {parseNetlist};
