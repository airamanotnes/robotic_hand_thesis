'use strict';
const { app, dialog, shell } = require('electron');
const fs = require('fs');
const path = require('path');

module.exports = function experimentMenu(getWindow) {
  return {
    label: 'Εργαλεία',
    submenu: [{
      label: 'Πειραματικές δοκιμές',
      click: async () => {
        const win = getWindow();
        if (!win || win.isDestroyed()) return;
        try {
          await win.webContents.executeJavaScript(`(async () => {
            if (!window.HandExperiments) {
              await new Promise((resolve, reject) => {
                const script = document.createElement('script');
                const timeout = setTimeout(() => reject(new Error('Experiment tool did not load.')), 8000);
                script.src = '/experiment-tools.js';
                script.onload = () => { clearTimeout(timeout); resolve(); };
                script.onerror = () => { clearTimeout(timeout); reject(new Error('Missing experiment-tools.js.')); };
                document.head.append(script);
              });
            }
            if (!window.HandExperiments) throw new Error('Experiment tool is incompatible.');
            await window.HandExperiments.open();
          })()`, true);
        } catch (error) {
          dialog.showErrorBox('Πειραματικές δοκιμές', error.message);
        }
      }
    }, {
      label: 'Φάκελος αποτελεσμάτων δοκιμών',
      click: async () => {
        try {
          const directory = path.join(app.getPath('userData'), 'experiments');
          fs.mkdirSync(directory, { recursive: true });
          const error = await shell.openPath(directory);
          if (error) throw new Error(error);
        } catch (error) { dialog.showErrorBox('Φάκελος δοκιμών', error.message); }
      }
    }]
  };
};
