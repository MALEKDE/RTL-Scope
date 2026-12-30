const columnWidth = 218;
const portSpacing = 23;
const timingPattern = /^(clk|clock|reset|rst)(?:_n)?$/i;
const controlPattern = /(?:^|_)(?:en|enable|we|wr|rd|sel|load|inc|op|opcode)(?:_|$)/i;

function organizeDiagram(nodes, signals) {
  const nets = new Map();
  const add = (node, signal, side) => {
    if (!nets.has(signal.net)) nets.set(signal.net, {id:signal.net, pins:[]});
    const pin = {node, signal, side};
    nets.get(signal.net).pins.push(pin);
    return pin;
  };
  const names = new Map();
  for (const signal of signals) {
    const previous = names.get(signal.net);
    if (!signal.name.startsWith('_ivl_') && (!previous || signal.direction)) names.set(signal.net, signal);
  }
  for (const node of nodes) {
    node.pins = [
      ...node.left.map(signal => add(node, signal, 'left')),
      ...node.right.map(signal => add(node, signal, 'right'))
    ];
  }
  for (const net of nets.values()) {
    const signal = names.get(net.id) || net.pins[0].signal;
    net.name = signal.name;
    net.width = signal.width;
    net.drivers = net.pins.filter(pin => pin.side === 'right' && pin.signal.direction !== 'inout');
    net.sinks = net.pins.filter(pin => pin.side === 'left' && pin.signal.direction !== 'inout');
    net.bidirectional = net.pins.filter(pin => pin.signal.direction === 'inout');
    net.timing = [net.name, ...net.pins.map(pin => pin.signal.name)].some(name => timingPattern.test(name));
    net.control = controlPattern.test(net.name);
  }

  const blocks = nodes.filter(node => node.child || node.cell);
  const edges = [];
  for (const net of nets.values()) {
    if (net.timing) continue;
    for (const source of net.drivers) for (const target of net.sinks) {
      if (source.node !== target.node) edges.push([source.node, target.node, net.control ? 1 : 4]);
    }
  }
  const incoming = new Map(nodes.map(node => [node, []]));
  const outgoing = new Map(nodes.map(node => [node, []]));
  for (const edge of edges) {
    outgoing.get(edge[0]).push(edge);
    incoming.get(edge[1]).push(edge);
  }
  // Break feedback ties by preferring the block with the strongest remaining outputs.
  const remaining = new Set(blocks);
  const ordered = [];
  while (remaining.size) {
    let choice, best = -Infinity;
    for (const block of remaining) {
      const before = incoming.get(block).filter(([from]) => remaining.has(from));
      if (!before.length) { choice = block; break; }
      const after = outgoing.get(block).filter(([, to]) => remaining.has(to));
      const score = after.reduce((sum, edge) => sum + edge[2], 0) - before.reduce((sum, edge) => sum + edge[2], 0);
      if (score > best) { best = score; choice = block; }
    }
    remaining.delete(choice);
    ordered.push(choice);
  }
  const placed = new Set();
  for (const block of ordered) {
    block.rank = 1;
    for (const [source,, weight] of incoming.get(block)) {
      if (placed.has(source) && weight > 1) block.rank = Math.max(block.rank, source.rank + 1);
    }
    placed.add(block);
  }
  const maxRank = ordered.reduce((max, block) => Math.max(max, block.rank), 0);
  const output = nodes.find(node => node.boundary === 'output');
  if (output) output.rank = maxRank + 1;
  const input = nodes.find(node => node.boundary === 'input');
  if (input) input.rank = 0;
  const ranks = [...new Set(nodes.map(node => node.rank))].sort((a,b) => a-b);
  const columns = ranks.map(rank => nodes.filter(node => node.rank === rank));
  const columnOf = new Map();
  columns.forEach((column, index) => column.forEach(node => columnOf.set(node, index)));

  const rowOrder = new Map();
  const updateOrder = () => columns.forEach(column => column.forEach((node,index) => rowOrder.set(node,index)));
  updateOrder();
  for (let pass = 0; pass < 4; pass++) {
    const columnsToSort = pass % 2 ? [...columns].reverse() : columns;
    for (const column of columnsToSort) {
      const score = new Map(column.map(node => {
        const neighbors = pass % 2 ? outgoing.get(node).map(edge => edge[1]) : incoming.get(node).map(edge => edge[0]);
        const otherColumns = neighbors.filter(peer => columnOf.get(peer) !== columnOf.get(node));
        return [node, otherColumns.length ? otherColumns.reduce((sum, peer) => sum + rowOrder.get(peer), 0) / otherColumns.length : rowOrder.get(node)];
      }));
      column.sort((a,b) => score.get(a) - score.get(b));
      updateOrder();
    }
  }

  const channels = Array.from({length:columns.length + 1}, () => new Map());
  const routes = [];
  for (const net of nets.values()) {
    if (net.pins.length < 2 || (!net.bidirectional.length && (!net.drivers.length || !net.sinks.length))) continue;
    const endpoints = [...net.drivers, ...net.sinks, ...net.bidirectional];
    for (const pin of endpoints) {
      pin.channel = columnOf.get(pin.node) + (pin.side === 'right' ? 1 : 0);
      if (!channels[pin.channel].has(net.id)) channels[pin.channel].set(net.id, channels[pin.channel].size);
    }
    const indices = new Set(endpoints.map(pin => pin.channel));
    const feedback = net.drivers.some(driver => net.sinks.some(sink => columnOf.get(driver.node) >= columnOf.get(sink.node)));
    routes.push({...net, endpoints, spansChannels:indices.size > 1, bottom:feedback || net.timing});
  }

  const getLabelLength = pin => pin.signal.name.length + 5;
  const widths = columns.map(column => column.reduce((width, node) => {
    const side = name => node.pins.filter(pin => pin.side === name).reduce((max,pin) => Math.max(max,getLabelLength(pin)),0);
    return Math.max(width, node.title.length * 8 + 30, (side('left') + side('right')) * 7 + 24);
  }, columnWidth));
  const trackSpacing = 11;
  const horizontalSpacing = 20;
  const topCount = routes.filter(route => route.spansChannels && !route.bottom).length;
  const blockStart = 69 + topCount * horizontalSpacing;
  const channelStarts = [16];
  let maxY = blockStart;
  for (const [index, column] of columns.entries()) {
    const channelEnd = channelStarts[index] + 44 + channels[index].size * trackSpacing;
    channelStarts.push(channelEnd + widths[index]);
    let y = blockStart;
    for (const node of column) {
      node.x = channelEnd;
      node.y = y;
      node.width = widths[index];
      for (const side of ['left','right']) {
        const pins = node.pins.filter(pin => pin.side === side);
        // Preserve signal groups and align ordinary pins with their neighboring blocks.
        const score = pin => {
          const net = nets.get(pin.signal.net);
          if (net.timing) return -10;
          const peers = net.pins.filter(peer => peer.node !== node);
          return peers.length ? peers.reduce((sum, peer) => sum + rowOrder.get(peer.node), 0) / peers.length : 0;
        };
        pins.sort((a,b) => score(a) - score(b));
        pins.forEach((pin, position) => {
          pin.x = node.x + (side === 'right' ? node.width : 0);
          pin.y = y + 61 + portSpacing * position + (side === 'right' ? 6 : 0);
        });
      }
      node.height = 68 + portSpacing * Math.max(node.left.length,node.right.length);
      y += portSpacing * Math.ceil((node.height + 34) / portSpacing);
      maxY = Math.max(maxY, y);
    }
  }

  let topTrack = 0, bottomTrack = 0;
  for (const route of routes) {
    const channelPins = new Map();
    for (const pin of route.endpoints) {
      if (!channelPins.has(pin.channel)) channelPins.set(pin.channel, []);
      channelPins.get(pin.channel).push(pin);
    }
    const rail = route.bottom ? maxY + bottomTrack * horizontalSpacing : 52 + topTrack * horizontalSpacing;
    if (route.spansChannels) {
      if (route.bottom) bottomTrack++;
      else topTrack++;
    }
    route.segments = [];
    route.junctions = [];
    const tracks = [];
    for (const [channel, pins] of channelPins) {
      const x = channelStarts[channel] + 21 + channels[channel].get(route.id) * trackSpacing;
      const yValues = pins.map(pin => pin.y);
      if (route.spansChannels) yValues.push(rail);
      const minY = Math.min(...yValues), maxY = Math.max(...yValues);
      tracks.push(x);
      if (minY !== maxY) route.segments.push([x,minY,x,maxY]);
      for (const pin of pins) {
        route.segments.push([x,pin.y,pin.x,pin.y,route.sinks.includes(pin)]);
        if (pin.y > minY && pin.y < maxY) route.junctions.push([x,pin.y]);
      }
    }
    if (route.spansChannels) {
      const start = Math.min(...tracks), end = Math.max(...tracks);
      route.segments.push([start,rail,end,rail]);
      for (const x of tracks) {
        if (x > start && x < end) route.junctions.push([x,rail]);
      }
      route.labelAt = [(start + end) / 2,rail-5];
    } else {
      // Endpoint labels carry the net name when a wiring channel is too narrow for a center label.
      route.labelAt = null;
    }
  }
  return {
    routes,
    pins:nodes.flatMap(node => node.pins),
    width:Math.max(650, channelStarts.at(-1) + channels.at(-1).size * trackSpacing + 60),
    height:Math.max(340, maxY + bottomTrack * horizontalSpacing + 22)
  };
}
