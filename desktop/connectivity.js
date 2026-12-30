'use strict';
const compare = (a,b) => a < b ? -1 : a > b ? 1 : 0;
const byId = (a,b) => compare(a.id,b.id);
const range = (width,right=0) => ({left:right+width-1,right});
const messages = {
  'unattached-port':'Icarus reports no attached nexus.',
  'virtual-port':'Icarus reports a virtual pin. Its connections may be procedural.',
  'unsupported-port-shape':'The port layout could not be represented as one packed vector.',
  'driver-not-observed':'No structural driver was observed in this scope.',
  'load-not-observed':'No structural load was observed in this scope.'
};

function page(scope,children) {
  const groups = new Map(), ids = new Map(), warnings = [], constructs = [], mappings = [];
  function warn(code,target,message=messages[code]) { warnings.push({code,target,message}); }
  for (const node of [scope,...children]) {
    const boundary = node === scope;
    for (const {name,net,direction,width,range:bounds,issue} of node.signals) {
      const id = node.path+'.'+name;
      if (!direction && (!boundary || name.startsWith('_ivl_'))) continue;
      if (!groups.has(net)) groups.set(net,{aliases:new Set(),drivers:[],loads:[],bidirectional:[]});
      const group = groups.get(net);
      if (boundary) group.aliases.add(id);
      if (!direction) continue;
      if (issue) warn(issue,id);
      const role = direction === 'inout' ? 'bidirectional' : (direction === 'input') === boundary ? 'drivers' : 'loads';
      group[role].push({id,direction,width,range:bounds || (width ? range(width) : undefined),issue});
    }
    if (!node.instance) constructs.push({id:node.path,kind:node.type,compilerName:node.cellName,issue:node.issue});
    if (node.issue) warn(node.issue,node.path,node.type+(node.issue === 'procedural-connectivity' ?
      ' process is present. Its internal assignments are outside the structural net model.' :
      ' has incomplete structural information.'));
  }
  const nets = [];
  for (const [raw,group] of groups) {
    const {drivers,loads,bidirectional} = group;
    const endpoints = [...drivers,...loads,...bidirectional];
    const aliases = [...group.aliases].sort();
    const id = aliases[0] || endpoints.map(p=>p.id).sort()[0] || 'unidentified';
    ids.set(raw,id);
    const issues = new Set(endpoints.map(p=>p.issue).filter(Boolean));
    if (raw.startsWith('unattached:')) {
      if (!issues.size) issues.add('unattached-port');
    } else if (!bidirectional.length && !!drivers.length !== !!loads.length) {
      const code = drivers.length ? 'load-not-observed' : 'driver-not-observed';
      issues.add(code);
      warn(code,id);
    }
    nets.push({id,aliases,drivers:drivers.sort(byId),loads:loads.sort(byId),
      bidirectional:bidirectional.sort(byId),issues:[...issues].sort()});
  }
  for (const cell of children.filter(c=>c.adapter && !c.issue)) {
    const inputs = cell.signals.filter(p=>p.direction === 'input');
    const output = cell.signals.find(p=>p.direction === 'output');
    if (!output || !inputs.length) continue;
    const {path:operation,type:kind,sliceWidth:w,sliceOffset:start} = cell;
    const [input] = inputs;
    function append(pin,fromOffsets,toOffsets) {
      mappings.push({operation,kind,from:ids.get(pin.net),to:ids.get(output.net),fromOffsets,toOffsets});
    }
    if (w) {
      if (kind.startsWith('Slice') && start+w <= input.width && w === output.width) append(input,range(w,start),range(w));
      else if (kind.startsWith('Insert') && start+w <= output.width && w === input.width) append(input,range(w),range(w,start));
      else warn('unresolved-adapter-range',operation,'The adapter range does not fit the observed pins.');
    } else if (kind === 'Concatenate' && inputs.every(p=>p.width) && inputs.reduce((n,p)=>n+p.width,0) === output.width) {
      let offset = 0;
      for (const pin of inputs) {
        append(pin,range(pin.width),range(pin.width,offset));
        offset += pin.width;
      }
    } else if (['NetBUFZ','BUF','BUFZ'].includes(kind) && inputs.length === 1 && input.width && input.width === output.width)
      append(input,range(input.width),range(output.width));
    else warn('unresolved-adapter-range',operation,"The adapter's bit mapping could not be verified.");
  }
  mappings.sort((a,b)=>compare(a.operation,b.operation)||a.toOffsets.right-b.toOffsets.right||compare(a.from,b.from));
  warnings.sort((a,b)=>compare(a.target,b.target)||compare(a.code,b.code)||compare(a.message,b.message));
  return {scope:scope.path,nets:nets.sort(byId),constructs:constructs.sort(byId),warnings,mappings};
}

function connectivity(scopes,top) {
  const instances = scopes.filter(s=>s.instance).sort((a,b)=>compare(a.path,b.path));
  const children = new Map(instances.map(s=>[s.path,[]]));
  for (const s of scopes) {
    if (s.owner) children.get(s.owner)?.push(s);
    else if (s.instance) {
      let parent = s.path;
      while (parent.includes('.')) {
        parent = parent.slice(0,parent.lastIndexOf('.'));
        if (children.has(parent)) { children.get(parent).push(s); break; }
      }
    }
  }
  return {schemaVersion:1,top,scopes:instances.map(s=>page(s,children.get(s.path)))};
}
module.exports = {connectivity};
