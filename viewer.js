const optionFields = ['includes', 'defines', 'parameters'];
const byId = id => document.getElementById(id);
const post = (action, fields = {}) => {
  const message = {action,...fields};
  if (window.rtlDesktop) window.rtlDesktop.post(message);
  else window.webkit.messageHandlers.native.postMessage(message);
};
if (window.rtlDesktop) {
  byId('open').title = 'Open RTL (Ctrl+O) or use File → Open Folder';
  byId('build').title = 'Generate diagram (Ctrl+Enter)';
}
const canvas = byId('canvas');
const diagramCamera = createDiagramCamera(canvas, byId('scale'));
const svgNS = 'http://www.w3.org/2000/svg';
let renderSequence = 0;
let renderedScope;
let renderMetrics;
let scopes = [], active, svg, busy = false, sources = [], sourceOrder = [];
let scopeViews = new Map();
let activeSelection;
let isolate = false;
let redrawSelection;
let updateWaveLabels;
let connectivity = new Map();
let instanceIndex = new Map(), childrenIndex = new Map(), portIndex = new Map(), adapterIndex = new Map();
const modules = () => [...instanceIndex.values()];
function parent(scope) {
  let path = scope.path;
  while (path.includes('.')) {
    path = path.slice(0, path.lastIndexOf('.'));
    if (instanceIndex.has(path)) return instanceIndex.get(path);
  }
}
function indexDesign() {
  instanceIndex = new Map(scopes.filter(scope => scope.instance).map(scope => [scope.path, scope]));
  childrenIndex = new Map();
  portIndex = new Map();
  adapterIndex = new Map();
  for (const scope of scopes) {
    if (scope.instance) {
      const owner = parent(scope)?.path;
      if (owner) {
        if (!childrenIndex.has(owner)) childrenIndex.set(owner, []);
        childrenIndex.get(owner).push(scope);
      }
      for (const pin of ports(scope)) {
        if (!portIndex.has(pin.net)) portIndex.set(pin.net, []);
        portIndex.get(pin.net).push(scope.path + '.' + pin.name + '  ' + pin.direction);
      }
    } else if (scope.adapter) {
      for (const pin of scope.signals) {
        if (!adapterIndex.has(pin.net)) adapterIndex.set(pin.net, []);
        adapterIndex.get(pin.net).push(scope);
      }
    }
  }
}
function traceNets(start) {
  const visited = new Set([start]);
  const queue = [start];
  const adapters = new Set();
  for (let index = 0; index < queue.length; index++) {
    for (const cell of adapterIndex.get(queue[index]) || []) {
      if (adapters.has(cell)) continue;
      adapters.add(cell);
      for (const pin of cell.signals) {
        if (!visited.has(pin.net)) { visited.add(pin.net); queue.push(pin.net); }
      }
    }
  }
  return {visited, adapters};
}
const localName = (scope, owner) => owner ? scope.path.slice(owner.path.length + 1) : scope.path;
const ports = scope => scope.signals.filter(signal => signal.direction);
const status = value => byId('status').textContent = value;

function svgElement(tag, attributes, container, value) {
  const node = document.createElementNS(svgNS, tag);
  for (const [name, content] of Object.entries(attributes)) node.setAttribute(name, content);
  if (value !== undefined) node.textContent = value;
  container.append(node);
  return node;
}

function enableDiagramControls(enabled) {
  for (const id of ['fit', 'minus', 'scale', 'plus', 'search']) byId(id).disabled = !enabled;
}

function empty(title, detail, diagnostic) {
  enableDiagramControls(false);
  diagramCamera.clear();
  updateWaveLabels = undefined;
  canvas.replaceChildren();
  const panel = document.createElement('div');
  panel.className = 'empty';
  if (diagnostic) panel.setAttribute('role', 'alert');
  const heading = document.createElement('h3');
  heading.textContent = title;
  const description = document.createElement(diagnostic ? 'pre' : 'p');
  description.textContent = detail;
  panel.append(heading, description);
  canvas.append(panel);
}

function projectFiles(project) {
  renderSequence++;
  sources = project.files;
  byId('search').value = '';
  byId("editSources").disabled = !sources.length;
  scopes = [];
  connectivity.clear();
  scopeViews.clear();
  activeSelection = undefined;
  byId('isolate').disabled = true;
  byId('openSource').disabled = true;
  byId('warnings').disabled = true;
  byId('warnings').textContent = 'Warnings';
  indexDesign();
  active = svg = undefined;
  diagramCamera.clear();
  byId('tree').replaceChildren();
  byId('files').replaceChildren(...project.files.map((name, index) => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.textContent = name;
    button.title = name;
    button.onclick = () => post('source', {index: String(index)});
    item.append(button);
    return item;
  }));
  byId("saveProject").disabled = !project.files.length;
  const choices = byId('top');
  choices.replaceChildren(...project.modules.map(name => new Option(name, name)));
  if (project.preferred[0]) choices.value = project.preferred[0];
  byId('up').disabled = byId('export').disabled = true;
  byId('path').textContent = 'Diagram';
  setBusy(false);
  if (project.modules.length) empty('Choose a top module', 'Click Generate to draw its hierarchy and wiring.');
  else empty('No modules found', 'Add a Verilog file with a module declaration.', true);
  status(project.modules.length ? project.files.length + (project.files.length === 1 ? ' source file' : ' source files') : 'No module declarations found.');
}

function setBusy(value) {
  busy = value;
  canvas.setAttribute('aria-busy', String(value));
  byId('build').textContent = value ? 'Building…' : 'Generate';
  byId('open').disabled = byId('sample').disabled = byId('openProject').disabled = value;
  byId('build').disabled = byId('top').disabled = value || !byId('top').options.length;
}
function building() {
  setBusy(true);
  byId('export').disabled = true;
  status('Elaborating Verilog…');
}
function failed(message) {
  setBusy(false);
  if (!svg) empty('Could not build diagram', message, true);
  else {
    const error = document.createElement('dialog');
    const text = document.createElement('pre');
    text.textContent = message;
    const close = document.createElement('button');
    close.textContent = 'Close';
    close.onclick = () => error.remove();
    error.append(text, close);
    document.body.append(error);
    error.setAttribute('aria-label', 'Build failed');
    error.oncancel = () => error.remove();
    error.showModal();
    byId('export').disabled = false;
  }
  status(message.split('\n')[0]);
}

function setConnectivity(report) {
  connectivity = new Map(report.scopes.map(page => [page.scope, page]));
}

function showDesign(design) {
  scopes = design;
  indexDesign();
  setBusy(false);
  render(modules().find(scope => !parent(scope)));
}

function updateTree() {
  const filter = byId('search').value.trim().toLowerCase();
  byId('tree').replaceChildren(...modules().filter(item =>
    (item.path + ' ' + item.type).toLowerCase().includes(filter)).map(item => {
    const button = document.createElement('button');
    button.textContent = localName(item, parent(item));
    button.title = item.path + ' • ' + item.type;
    button.setAttribute('aria-current', String(item === active));
    let depth = 0;
    for (let ancestor = parent(item); ancestor; ancestor = parent(ancestor)) depth++;
    button.style.paddingLeft = 8 + depth * 13 + 'px';
    button.onclick = () => renderAndFit(item);
    return button;
  }));
  if (filter && !byId('tree').firstElementChild) byId('tree').textContent = 'No matching instances';
}

function render(scope) {
  if (active?.path === renderedScope && svg) scopeViews.set(active.path, {camera:diagramCamera.snapshot(),selection:activeSelection});
  active = scope;
  const remembered = scopeViews.get(scope.path);
  activeSelection = remembered?.selection;
  byId('isolate').disabled = !activeSelection;
  const children = childrenIndex.get(scope.path) || [];
  const crumbs = [];
  for (let entry = scope; entry; entry = parent(entry)) crumbs.unshift(entry);
  byId('path').replaceChildren(...crumbs.map(entry => {
    const crumb = document.createElement(entry === scope ? 'span' : 'button');
    crumb.textContent = localName(entry,parent(entry));
    if (entry !== scope) crumb.onclick = () => renderAndFit(entry);
    return crumb;
  }));
  byId('up').disabled = !parent(scope);
  updateTree();
  const page = connectivity.get(scope.path);
  const warnings = page?.warnings || [];
  byId('warnings').textContent = warnings.length ? warnings.length + ' warnings' : 'Warnings';
  byId('warnings').disabled = !warnings.length;
  byId('warnings').onclick = () => {
    byId('warningTitle').textContent = scope.path + ' · ' + warnings.length + ' warnings';
    byId('warningList').replaceChildren(...warnings.map(warning => {
      const li = document.createElement('li');
      li.textContent = warning.target + ' — ' + warning.message;
      return li;
    }));
    byId('warningDialog').showModal();
  };
  const issuesByEndpoint = new Map();
  const recordByEndpoint = new Map();
  for (const net of page?.nets || []) {
    for (const endpoint of [...net.drivers, ...net.loads, ...net.bidirectional]) {
      recordByEndpoint.set(endpoint.id, net);
      if (net.issues.length) issuesByEndpoint.set(endpoint.id, endpoint.issue || net.issues.join(', '));
    }
  }
  const cells = scopes.filter(item => item.owner === scope.path && item.issue !== 'procedural-connectivity' &&
    (item.adapter || item.issue || byId('internalLogic').checked));
  const boundary = ports(scope);
  const nodes = [
    {title:'Inputs', boundary:'input', subtitle:scope.type, left:[], right:boundary.filter(pin => pin.direction !== 'output'), rank:0},
    ...[...children, ...cells].map(child => ({
      title:child.instance ? localName(child, scope) : child.type,
      subtitle:child.instance ? child.type : child.cellName, child:child.instance ? child : undefined, cell:!child.instance, issue:child.issue, recordPath:child.path,
      left:ports(child).filter(pin => pin.direction !== 'output'),
      right:ports(child).filter(pin => pin.direction === 'output'), rank:1
    })),
    {title:'Outputs', boundary:'output', subtitle:scope.type, left:boundary.filter(pin => pin.direction === 'output'), right:[]}
  ].filter(node => node.child || node.cell || node.left.length || node.right.length);
  const sequence = ++renderSequence;
  const requested = clockMS();
  scheduleLayout(nodes, scope.signals, result => {
    if (sequence !== renderSequence) return;
    const drawStart = clockMS();
    drawDiagram(result.nodes, result.diagram, scope, children, cells, recordByEndpoint, issuesByEndpoint, page, remembered);
    renderMetrics = {scope:scope.path, layoutMS:result.layoutMS, renderMS:clockMS()-drawStart,
      elapsedMS:clockMS()-requested, engine:result.engine};
    canvas.dataset.layoutEngine = result.engine;
    byId('status').title = 'Layout on ' + result.engine + ': ' + result.layoutMS.toFixed(1) +
      ' ms · SVG construction: ' + renderMetrics.renderMS.toFixed(1) + ' ms';
  });
}

function drawDiagram(nodes, diagram, scope, children, cells, recordByEndpoint, issuesByEndpoint, page, remembered) {
  renderedScope = scope.path;
  const {routes,pins,width,height} = diagram;
  canvas.replaceChildren();
  canvas.classList.add('has-diagram');
  const stage = document.createElement('div');
  stage.className = 'diagram-stage';
  canvas.append(stage);
  svg = svgElement('svg', {viewBox:'0 0 ' + width + ' ' + height, role:'img', 'aria-label':scope.path}, stage);
  svg.dataset.width = width;
  svg.dataset.height = height;
  const light = document.documentElement.dataset.theme !== 'dark';
  const paper = light ? '#fffdf4' : '#141412';
  const ink = light ? '#0a0a09' : '#fffdf4';
  const warning = light ? '#a52c00' : '#ffc366';
  svgElement('rect', {width, height, fill:paper}, svg);
  const defs = svgElement('defs', {}, svg);
  const grid = svgElement('pattern', {id:'grid', width:18,height:18,patternUnits:'userSpaceOnUse'}, defs);
  svgElement('circle', {cx:1,cy:1,r:1,fill:light?'#87857d':'#57574d'}, grid);
  svgElement('rect', {width,height,fill:'url(#grid)'}, svg);
  const text = (x,y,value,options={},layer=svg) => svgElement('text', {x,y,fill:ink,
    'font-family':'ui-monospace, Menlo, monospace','font-size':12,'font-weight':600,...options
  }, layer, value);
  text(42, 37, scope.path === scope.type ? scope.path : scope.path + ' / ' + scope.type, {'font-size':16, 'font-weight':700});
  if (!children.length && !cells.length) text(42, height-25, 'Leaf module · port interface', {});

  const palette = light ? ['#ffd900','#c51e08','#1556ad','#a22763','#006350'] :
    ['#ffd900','#ff715e','#71bdff','#ff96dc','#54ebbe'];
  const colors = new Map();
  const wireElements = new Map();
  const routeIndex = new Map();
  const rawByID = new Map();
  const endpointID = pin => (pin.node.recordPath || scope.path) + '.' + pin.signal.name;
  for (const pin of pins) {
    const record = recordByEndpoint.get(endpointID(pin));
    if (record) rawByID.set(record.id, pin.signal.net);
  }
  const wireLayer = svgElement('g', {class:'wires'}, svg);
  enableDiagramControls(true);
  byId('openSource').disabled = false;
  byId('openSource').onclick = () => {
    const route = routeIndex.get(activeSelection?.net);
    const pin = activeSelection?.endpoint && pins.find(pin => endpointID(pin) === activeSelection.endpoint);
    if (route) post('sourceLocation',{module:scope.type,signal:route.name});
    else if (pin) post('sourceLocation',{module:pin.node.child?.type || scope.type,signal:pin.signal.name});
    else post('sourceLocation',{module:scope.type});
  };
  const baseStatus = children.length + ' modules · ' + routes.length + ' routed nets';
  function selectWires(visible, message, selection) {
    activeSelection = selection;
    byId('isolate').disabled = !selection;
    byId('isolate').setAttribute('aria-pressed', String(isolate));
    for (const [id, group] of wireElements) {
      const show = (!byId('hideTiming').checked || !routeIndex.get(id).timing) &&
        (!isolate || !visible || visible.has(id));
      group.setAttribute('display', show ? 'inline' : 'none');
      group.setAttribute('opacity', !visible ? '.82' : visible.has(id) ? '1' : '.12');
    }
    if (visible) {
      for (const id of visible) {
        const group = wireElements.get(id);
        if (group) wireLayer.append(group);
      }
    }
    status(message);
    updateWaveLabels?.();
  }
  function highlight(net) {
    const route = routeIndex.get(net);
    if (!route) return;
    const name = pin => pin.node.title + '.' + pin.signal.name;
    const left = [...route.drivers, ...route.bidirectional].map(name).join(', ');
    const right = route.sinks.map(name).join(', ');
    selectWires(new Set([net]), route.name + ' · ' + [left,right].filter(Boolean).join(' → '), {net});
  }
  function highlightBits(pin, offsets) {
    const record = recordByEndpoint.get(endpointID(pin));
    if (!record) { highlight(pin.signal.net); return; }
    const ranges = traceBitRanges(page, record.id, ...offsets);
    const visible = new Set([...ranges.keys()].map(id => rawByID.get(id)));
    selectWires(visible, pin.node.title + '.' + pin.signal.name + ' · ' + ranges.size + ' mapped nets',
                {endpoint:endpointID(pin),offsets});
  }
  function clearHighlight() {
    selectWires(null, baseStatus, undefined);
  }
  redrawSelection = () => {
    const pin = activeSelection?.endpoint && pins.find(pin => endpointID(pin) === activeSelection.endpoint);
    if (pin) highlightBits(pin,activeSelection.offsets);
    else if (routeIndex.has(activeSelection?.net)) highlight(activeSelection.net);
    else clearHighlight();
  };
  canvas.onclick = event => {
    if (!event.target.closest('[data-interactive]')) clearHighlight();
  };
  for (const [index, route] of routes.entries()) {
    const color = route.timing ? ink : palette[index % palette.length];
    colors.set(route.id, color);
    routeIndex.set(route.id, route);
    const group = svgElement('g', {stroke:color,fill:'none',opacity:'.82',
      'data-interactive':'wire','data-net':route.name}, wireLayer);
    wireElements.set(route.id, group);
    const label = route.name + (route.width > 1 ? ' · ' + route.width + ' bits' : '');
    const endpoints = route.endpoints.map(pin => pin.node.title + '.' + pin.signal.name);
    svgElement('title', {}, group, label + '\n' + endpoints.join(' · '));
    for (const [x1,y1,x2,y2,arrow] of route.segments) {
      const d = `M${x1} ${y1} L${x2} ${y2}`;
      const weight = route.timing ? 1.8 : route.width > 1 ? 4 : 3;
      if (light && color === '#ffd900') svgElement('path', {d,stroke:ink,'stroke-width':weight+2},group);
      svgElement('path', {d,'stroke-width':weight,
        ...(route.timing ? {'stroke-dasharray':'5 3'} : {})}, group);
      svgElement('path', {d,stroke:'transparent','stroke-width':11,class:'signal-hit'}, group);
      if (arrow) {
        const back = Math.sign(x2-x1) * 8;
        svgElement('path',{d:`M${x2-back} ${y2-4} L${x2} ${y2} L${x2-back} ${y2+4}`,'stroke-width':1.6},group);
      }
    }
    for (const [cx,cy] of route.junctions) svgElement('circle',{cx,cy,r:3,fill:color,stroke:'none'},group);
    if (route.labelAt) {
      text(...route.labelAt,label,{fill:light && color === '#ffd900' ? ink : color,'text-anchor':'middle',stroke:paper,
        'stroke-width':4,'paint-order':'stroke','font-size':10,'pointer-events':'none'},group);
    }
    group.onclick = event => {
      if (event?.metaKey || event?.ctrlKey) post('sourceLocation',{module:scope.type,signal:route.name});
      else highlight(route.id);
    };
  }
  for (const node of nodes) {
    const box = {width:node.width,height:node.height};
    svgElement('rect', {...box,x:node.x+5,y:node.y+5,fill:ink,'pointer-events':'none'},svg);
    const card = svgElement('rect', {...box,x:node.x,y:node.y,'data-block':node.title,
      fill:paper,stroke:node.issue ? warning : ink,'stroke-width':3,...(node.issue ? {'stroke-dasharray':'5 3','data-incomplete':node.issue} : {})}, svg);
    if (node.issue) svgElement('title', {}, card, node.issue);
    const title = text(node.x+14,node.y+23,node.title,{'font-size':14,'font-weight':700});
    text(node.x+14,node.y+43,node.subtitle,{'font-weight':400});
    if (node.child) {
      for (const target of [card,title]) {
        target.style.cursor = 'pointer';
        target.setAttribute('data-interactive', 'block');
        target.onclick = event => {
          if (event?.metaKey || event?.ctrlKey) post('sourceLocation',{module:node.child.type});
          else renderAndFit(instanceIndex.get(node.child.path));
        };
      }
    }
  }
  for (const pin of pins) {
    const left = pin.side === 'left';
    const endpoint = (pin.node.recordPath || scope.path) + '.' + pin.signal.name;
    const issue = pin.signal.issue || issuesByEndpoint.get(endpoint);
    const color = colors.get(pin.signal.net) || '#68788b';
    const dot = svgElement('rect',{x:pin.x-5,y:pin.y-5,width:10,height:10,fill:issue?warning:color,
      stroke:ink,'stroke-width':1.6,...(issue ? {'data-incomplete':issue} : {})},svg);
    if (issue) svgElement('title', {}, dot, endpoint + ' · ' + issue);
    const name = pin.signal.name + (pin.signal.width > 1 ? ' · ' + pin.signal.width : '') +
      (pin.signal.direction === 'inout' ? ' ↔' : '');
    const label = text(pin.x+(left?11:-11),pin.y+4,name,{'text-anchor':left?'start':'end'});
    for (const target of [dot,label]) {
      target.style.cursor = 'pointer';
      target.onclick = () => {
        if (pin.signal.width > 0) highlightBits(pin, [0, pin.signal.width - 1]);
        else highlight(pin.signal.net);
      };
      target.setAttribute('data-interactive','port');
      target.ondblclick = () => {
        byId('signalTitle').textContent = name;
        const record = recordByEndpoint.get(endpointID(pin));
        const mapped = record && pin.signal.width ? traceBitRanges(page, record.id, 0, pin.signal.width - 1) : new Map();
        const direct = portIndex.get(pin.signal.net) || [];
        const related = [...mapped.keys()].filter(id => id !== record?.id)
          .flatMap(id => portIndex.get(rawByID.get(id)) || []);
        byId('traceRange').value = '';
        byId('traceError').textContent = '';
        byId('traceRange').disabled = byId('traceBits').disabled = !record || !pin.signal.width;
        byId('traceBits').onclick = () => {
          const offsets = portOffsets(pin.signal, byId('traceRange').value);
          if (!offsets) {
            byId('traceError').textContent = 'Enter a bit or range within this port’s declared bounds.';
            return;
          }
          byId('signalInspector').close();
          highlightBits(pin, offsets);
        };
        byId('signalDetails').textContent = [
          ...(issue ? ['Connectivity warning: ' + issue,''] : []), 'Shared net', ...direct, '', 'Connected through mapped bits in this view', ...new Set(related)
        ].join('\n');
        const path = (pin.node.child || scope).path + '.' + pin.signal.name;
        byId('inspectWave').disabled = !waveform || pin.node.cell;
        byId('inspectWave').onclick = () => openPortWaveform(path);
        byId('signalInspector').showModal();
      };
    }
  }
  const valueLayer = svgElement('g', {'pointer-events':'none', 'aria-label':'recorded values'}, svg);
  updateWaveLabels = () => {
    valueLayer.replaceChildren();
    if (!byId('wireValues').checked || !waveform) return;
    const tick = Number(byId('waveTick').value);
    for (const route of routes) {
      if (wireElements.get(route.id).getAttribute('display') === 'none') continue;
      const path = scope.path + '.' + route.name;
      const value = valueOnPath(path,tick);
      if (value === null) continue;
      const segment = route.segments[0];
      const [x,y] = route.labelAt || [segment[0] + 5, Math.min(segment[1],segment[3]) + 12];
      const short = value.length > 24 ? value.slice(0,21) + '…' : value;
      text(x,y+13,short,{'font-size':11,'text-anchor':route.labelAt?'middle':'start',fill:light?'#185550':'#abf5df',
        stroke:paper,'stroke-width':4,'paint-order':'stroke'},valueLayer);
    }
  };
  byId('export').disabled = false;
  diagramCamera.mount(stage, width, height);
  diagramCamera.restore(remembered?.camera);
  redrawSelection();
}

function fitDiagram() {
  diagramCamera.fit();
}
byId('open').onclick = () => post('open');
byId('sample').onclick = () => post('sample');
function projectOptions(value) {
  for (const field of optionFields) byId(field).value = value[field].join('\n');
}
function buildOptions() {
  return JSON.stringify(Object.fromEntries(optionFields.map(field => [field,
    byId(field).value.split('\n').map(line => line.trim()).filter(Boolean)])));
}
function showSource([name, source, line]) {
  byId('sourceTitle').textContent = line ? name + ':' + line : name;
  const code = byId('sourceCode');
  const numbered = source.split('\n').map((text,index) => String(index+1).padStart(4) + '  ' + text);
  const index = Number(line) - 1;
  code.replaceChildren();
  let marker;
  if (index >= 0 && index < numbered.length) {
    marker = document.createElement('mark');
    marker.textContent = numbered[index];
    code.append(document.createTextNode(numbered.slice(0,index).join('\n') + (index ? '\n' : '')));
    code.append(marker, document.createTextNode('\n' + numbered.slice(index+1).join('\n')));
  } else code.textContent = numbered.join('\n');
  byId('sourcePreview').showModal();
  marker?.scrollIntoView({block:'center'});
}
byId('fit').onclick = fitDiagram;
function renderAndFit(scope) {
  render(scope);
}
byId('hideTiming').onchange = () => { if (svg) redrawSelection(); };
byId('isolate').onclick = () => {
  isolate = !isolate;
  if (svg) redrawSelection();
};
byId('internalLogic').onchange = () => { if (active) renderAndFit(active); };
function updateSourceOrder() {
  byId('sourceOrderList').replaceChildren(...sourceOrder.map((entry, index) => {
    const row = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = sources[entry];
    row.append(name);
    for (const [label, Delta, disabled] of [['Move up',-1,!index], ['Move down',1,index===sourceOrder.length-1], ['Remove',0,false]]) {
      const button = document.createElement('button');
      button.textContent = label;
      button.disabled = disabled;
      button.onclick = () => {
        sourceOrder.splice(index,1);
        if (Delta) sourceOrder.splice(index + Delta,0,entry);
        updateSourceOrder();
      };
      row.append(button);
    }
    return row;
  }));
}
byId('addSource').onclick = () => post('addSource', {top:byId('top').value, options:buildOptions()});
byId('editSources').onclick = () => {
  sourceOrder = sources.map((_, index) => index);
  updateSourceOrder();
  byId('sourceOrder').showModal();
};
byId('applySourceOrder').onclick = () => {
  byId('sourceOrder').close();
  post('sourceOrder', {indices:JSON.stringify(sourceOrder), top:byId('top').value, options:buildOptions()});
};
byId('settings').onclick = () => byId('buildSettings').showModal();
byId('openProject').onclick = () => post('openProject');
byId('saveProject').onclick = () => post('saveProject', {top:byId('top').value, options:buildOptions()});
function showSidebar(visible) {
  byId('project').hidden = !visible;
  byId('sidebar').setAttribute('aria-expanded', String(visible));
}
byId('sidebar').onclick = () => showSidebar(byId('project').hidden);
byId('search').oninput = updateTree;
byId('search').onkeydown = event => {
  if (event.key === 'Enter') byId('tree').firstElementChild?.click();
};
byId('build').onclick = () => !busy && post('build', {top:byId('top').value, options:buildOptions()});
document.addEventListener('keydown', event => {
  if (!(event.metaKey || event.ctrlKey) || document.querySelector('dialog[open]')) return;
  if (event.key === 'f' && !byId('search').disabled) {
    event.preventDefault();
    showSidebar(true);
    byId('search').select();
    byId('search').focus();
  }
  const target = {o:'open', s:'saveProject', Enter:'build'}[event.key];
  if (target && !byId(target).disabled) {
    event.preventDefault();
    byId(target).click();
  }
});
byId('up').onclick = () => active && parent(active) && renderAndFit(parent(active));
byId('minus').onclick = () => diagramCamera.zoomBy(1 / 1.22);
byId('plus').onclick = () => diagramCamera.zoomBy(1.22);
byId('scale').onclick = () => diagramCamera.actualSize();
byId('export').onclick = () => byId('exportDialog').showModal();
byId('exportConnectivity').onclick = () => {
  byId('exportDialog').close();
  post('exportConnectivity');
};
function exportDiagram(format) {
  byId('exportDialog').close();
  if (!svg) return;
  const copy = svg.cloneNode(true);
  copy.setAttribute('width', svg.dataset.width);
  copy.setAttribute('height', svg.dataset.height);
  for (const group of copy.querySelectorAll('g[opacity]')) group.setAttribute('opacity', '.74');
  const source = new XMLSerializer().serializeToString(copy);
  if (format === 'svg') {
    post('export', {format, svg: source});
    return;
  }
  const image = new Image();
  const uri = URL.createObjectURL(new Blob([source], {type:'image/svg+xml;charset=utf-8'}));
  image.onload = () => {
    try {
      const raster = document.createElement('canvas');
      const scale = Math.min(2, 8192 / Math.max(image.width, image.height));
      raster.width = Math.round(image.width * scale);
      raster.height = Math.round(image.height * scale);
      raster.getContext('2d').drawImage(image, 0, 0, raster.width, raster.height);
      const png = raster.toDataURL('image/png').split(',')[1];
      if (!png) throw Error('This diagram is too large to rasterize.');
      post('export', {format, png});
    } catch (error) { failed(error.message); }
    finally { URL.revokeObjectURL(uri); }
  };
  image.onerror = () => { URL.revokeObjectURL(uri); failed('Could not rasterize the diagram.'); };
  image.src = uri;
}
for (const [control, format] of [['exportSVG','svg'],['exportPNG','png'],['exportPDF','pdf']]) {
  byId(control).onclick = () => exportDiagram(format);
}
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  byId('theme').textContent = theme === 'light' ? 'Dark mode' : 'Light mode';
  if (active) render(active);
}
try { applyTheme(localStorage.getItem('rtl-theme') || 'light'); } catch {}
byId('theme').onclick = () => {
  const theme = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  applyTheme(theme);
  try { localStorage.setItem('rtl-theme', theme); } catch {}
};
empty('Open RTL', 'Select Verilog files or a folder to start a diagram.');
