function createDiagramCamera(viewport, percentage) {
  let stage, width, height, drag;
  let x = 0, y = 0, scale = 1;
  let space = false;

  function draw() {
    if (!stage) return;
    stage.style.transform = `translate(${x}px,${y}px) scale(${scale})`;
    percentage.textContent = (scale < .1 ? (scale * 100).toFixed(1) : Math.round(scale * 100)) + '%';
  }
  function resize(next, pivotX = viewport.clientWidth / 2, pivotY = viewport.clientHeight / 2) {
    if (!stage) return;
    next = Math.max(.001, Math.min(5, next));
    const factor = next / scale;
    x = pivotX - (pivotX - x) * factor;
    y = pivotY - (pivotY - y) * factor;
    scale = next;
    draw();
  }
  function fit() {
    if (!stage) return;
    scale = Math.max(.001, Math.min(1, (viewport.clientWidth - 36) / width, (viewport.clientHeight - 36) / height));
    x = (viewport.clientWidth - width * scale) / 2;
    y = (viewport.clientHeight - height * scale) / 2;
    draw();
  }
  viewport.addEventListener('wheel', event => {
    if (!stage) return;
    event.preventDefault();
    const bounds = viewport.getBoundingClientRect();
    const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1);
    resize(scale * Math.exp(-pixels * .0018), event.clientX - bounds.left, event.clientY - bounds.top);
  }, {passive:false});
  viewport.addEventListener('pointerdown', event => {
    if (!stage || (event.button !== 0 && event.button !== 1) ||
        (!space && event.button === 0 && event.target.closest('[data-interactive]'))) return;
    event.preventDefault();
    drag = {id:event.pointerId,startX:event.clientX,startY:event.clientY,x,y};
    viewport.setPointerCapture(event.pointerId);
    viewport.classList.add('is-panning');
  });
  viewport.addEventListener('pointermove', event => {
    if (!drag || drag.id !== event.pointerId) return;
    x = drag.x + event.clientX - drag.startX;
    y = drag.y + event.clientY - drag.startY;
    draw();
  });
  function endDrag(event) {
    if (drag?.id !== event.pointerId) return;
    drag = undefined;
    viewport.classList.remove('is-panning');
  }
  for (const type of ['pointerup','pointercancel','lostpointercapture']) viewport.addEventListener(type,endDrag);
  document.addEventListener('keydown', event => {
    if (event.code === 'Space' && !event.target.closest('input,textarea,button,select,dialog')) {
      space = true;
      if (stage) event.preventDefault();
    }
  });
  document.addEventListener('keyup', event => { if (event.code === 'Space') space = false; });
  window.addEventListener('blur', () => { space = false; });
  return {
    mount(element, designWidth, designHeight) {
      stage = element;
      width = designWidth;
      height = designHeight;
      stage.firstElementChild.setAttribute('width', width);
      stage.firstElementChild.setAttribute('height', height);
      fit();
    },
    clear() {
      stage = drag = undefined;
      viewport.classList.remove('has-diagram','is-panning');
    },
    fit,
    snapshot: () => ({x,y,scale}),
    restore(view) {
      if (!stage || !view) return;
      ({x,y,scale} = view);
      draw();
    },
    zoomBy: factor => resize(scale * factor),
    actualSize: () => resize(1)
  };
}
