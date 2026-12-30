'use strict';
const {contextBridge,ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('rtlDesktop',{post:message=>ipcRenderer.send('rtl-action',message)});
