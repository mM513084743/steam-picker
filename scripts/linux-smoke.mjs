/** Exercise a trusted unpacked Linux binary from a disposable native home. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright-core';
import { desktopTarget, verifyDesktopTarget } from './picker-target.mjs';

assert.equal(process.platform,'linux');
assert.equal(process.argv.length,3,'Pass the unpacked Linux executable');
const target = desktopTarget(process.argv[2]);
const home = fs.mkdtempSync(path.join(os.tmpdir(),'sp-linux-profile-'));
const profile = path.join(home,'隔离档案 test');
const steam = path.join(profile,'test-steam');
const library = path.join(home,'游戏库 A');
const env = {...process.env,HOME:home,XDG_DATA_HOME:path.join(home,'data'),XDG_CONFIG_HOME:path.join(home,'config'),
  XDG_CACHE_HOME:path.join(home,'cache'),STEAM_PICKER_USER_DATA:profile,STEAM_PICKER_TEST_ART:'1',PICKER_HEADLESS:'1'};
delete env.ELECTRON_RUN_AS_NODE;
delete env.STEAM_PICKER_DEVTOOLS;
const snapshot = JSON.stringify({
  steamid:'76561197960265729',generated_at:new Date().toISOString(),export_kind:'steam-picker-family-v1',
  family_groupid:'900001',members:[{steamid:'76561197960265729',role:1}],
  apps:[220,570].map(appid=>({appid,name:'测试游戏 '+appid,owner_steamids:['76561197960265729'],
    owned_by_me:true,app_type:0,exclude_reason:0,rt_playtime_raw:0})),
});

try {
  for (const root of [steam,library]) fs.mkdirSync(path.join(root,'steamapps'),{recursive:true});
  const alias = path.join(home,'alias');
  fs.symlinkSync(library,alias,'dir');
  fs.writeFileSync(path.join(steam,'steam.sh'),'#!/bin/sh\nexit 1\n',{mode:0o700});
  fs.writeFileSync(path.join(steam,'steamapps','libraryfolders.vdf'),
    '"libraryfolders" { "1" { "path" "'+library+'" } "2" { "path" "'+alias+'" } }');
  fs.writeFileSync(path.join(library,'steamapps','appmanifest_220.acf'),
    '"AppState" { "appid" "220" "StateFlags" "4" "SizeOnDisk" "1024" }');
  for (let run=1;run<=2;run++) {
    const app = await _electron.launch({executablePath:target.executablePath,cwd:home,env,
      chromiumSandbox:true,args:['--password-store=basic'],timeout:30000});
    try {
      const page = await app.firstWindow();
      await page.waitForLoadState('domcontentloaded');
      await verifyDesktopTarget(app,target,profile);
      const desktop = await app.evaluate(({app, shell, safeStorage, BrowserWindow})=>{
        // Stub the OS hand-off before exercising either Steam protocol URL.
        globalThis.testUrls = [];
        shell.openExternal = async url=>{ globalThis.testUrls.push(url); };
        const prefs = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences();
        return {sandbox:prefs.sandbox && !app.commandLine.hasSwitch('no-sandbox'),
          isolated:prefs.contextIsolation && !prefs.nodeIntegration,
          backend:safeStorage.getSelectedStorageBackend(), arch:process.arch};
      });
      assert.deepEqual(desktop,{sandbox:true,isolated:true,backend:'basic_text',arch:'x64'});
      const boot = await page.evaluate(()=>window.steamPicker.getBootstrap());
      assert.equal(boot.settings.canRememberKey,false);
      assert.equal(boot.settings.temporaryLogin,true);
      assert.equal(await page.evaluate(()=>window.steamPicker.isLinux),true);
      assert.equal(boot.steamAvailable,true);
      assert.equal(boot.install.libraries.length,2,'A symlink must not double-count one library');
      assert.equal(boot.install.fullyInstalledCount,1);
      if (run===1) {
        assert.equal(boot.profiles.length,0);
        await page.evaluate(text=>window.steamPicker.importSnapshot(text),snapshot);
      }
      const result = await page.evaluate(async()=>{
        const api = window.steamPicker;
        const lib = await api.getLibrary();
        return {ids:lib.games.map(g=>g.appid),installed:lib.games.filter(g=>g.fullyInstalled).map(g=>g.appid),
          launch:await api.launchGame(220,'run',lib.profile.id),
          install:await api.launchGame(570,'install',lib.profile.id),
          blocked:await api.launchGame(570,'run',lib.profile.id)};
      });
      assert.deepEqual(result.ids,[220,570]);
      assert.deepEqual(result.installed,[220]);
      assert.ok(result.launch.ok && result.install.ok && !result.blocked.ok);
      assert.deepEqual(await app.evaluate(()=>globalThis.testUrls),['steam://rungameid/220','steam://install/570']);
      if (run===2) await page.getByTestId('picker-page').waitFor({timeout:15000});
      console.log('PASS Linux sandbox, volatile login, isolated scan, launch intents and SQLite run',run);
    } finally { await app.close(); }
  }
} finally {
  fs.rmSync(home,{recursive:true,force:true});
}
