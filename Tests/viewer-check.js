// Run with JavaScriptCore by loading viewer.js and waveform.js between the harness and assertions.
function element(tag) {
  return {tag, children:[], dataset:{}, style:{}, options:[], value:'', classList:{toggle(){}, add(){}, remove(){}},
    attributes:{}, setAttribute(key,value){this.attributes[key]=value},
    getAttribute(key){return this.attributes[key]}, querySelectorAll(){return []},
    get firstElementChild(){return this.children[0]}, addEventListener(){},
    append(...children){this.children.push(...children)}, replaceChildren(...children){this.children=children},
    scrollTo(){}, clientWidth:950, clientHeight:620};
}
const elements = {};
const document = {
  documentElement:element('html'), addEventListener(){},
  getElementById(id){return elements[id] ||= element(id)},
  createElementNS(ns,tag){return element(tag)}, createElement:element
};

const window = {addEventListener(){}};
