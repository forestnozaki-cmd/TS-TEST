importScripts('lcd.js');
onmessage = e => postMessage(Lcd.read(e.data.gray, e.data.w, e.data.h));
