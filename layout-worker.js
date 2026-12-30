let diagramWorker;
let layoutSequence = 0;
const pendingLayouts = new Map();
const clockMS = () => typeof performance === 'undefined' ? Date.now() : performance.now();

function localLayout(nodes, signals) {
  const before = clockMS();
  const diagram = organizeDiagram(nodes, signals);
  return {nodes,diagram,layoutMS:clockMS() - before,engine:'main thread'};
}

function scheduleLayout(nodes, signals, resolve) {
  if (typeof Worker === 'undefined') { resolve(localLayout(nodes, signals)); return; }
  if (!diagramWorker) {
    const source = [
      'const columnWidth = ' + columnWidth,
      'const portSpacing = ' + portSpacing,
      'const timingPattern = ' + timingPattern,
      'const controlPattern = ' + controlPattern,
      organizeDiagram.toString(),
      `onmessage = ({data:{id,nodes,signals}}) => {
        try {
          const before = performance.now();
          const diagram = organizeDiagram(nodes, signals);
          postMessage({id,nodes,diagram,layoutMS:performance.now()-before,engine:'worker'});
        } catch (error) { postMessage({id,error:String(error)}); }
      }`
    ].join('\n');
    const url = URL.createObjectURL(new Blob([source], {type:'text/javascript'}));
    try {
      diagramWorker = new Worker(url);
    } catch {
      resolve(localLayout(nodes, signals));
      return;
    } finally { URL.revokeObjectURL(url); }
    diagramWorker.onmessage = ({data}) => {
      const request = pendingLayouts.get(data.id);
      pendingLayouts.delete(data.id);
      if (request) request.resolve(data.error ? localLayout(request.nodes,request.signals) : data);
    };
    diagramWorker.onerror = () => {
      diagramWorker.terminate();
      diagramWorker = undefined;
      for (const request of pendingLayouts.values()) {
        request.resolve(localLayout(request.nodes,request.signals));
      }
      pendingLayouts.clear();
    };
  }
  const id = ++layoutSequence;
  pendingLayouts.set(id,{nodes,signals,resolve});
  diagramWorker.postMessage({id,nodes,signals});
}
