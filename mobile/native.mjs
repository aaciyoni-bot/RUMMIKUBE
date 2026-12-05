import {Capacitor, CapacitorHttp, registerPlugin} from '@capacitor/core';
import {ScreenOrientation} from '@capacitor/screen-orientation';
import {AppUpdate, AppUpdateAvailability} from '@capawesome/capacitor-app-update';

if (Capacitor.isNativePlatform()) {
  window.RKNative = {orientation:{
    lock:orientation=>ScreenOrientation.lock({orientation}),
    unlock:()=>ScreenOrientation.unlock()
  }};
  if (Capacitor.getPlatform()==='android') {
    const google=registerPlugin('RackGoogle');
    window.RKNative.googleSignIn=()=>google.signIn();
  }
  let checking = false, offered = '', lastCheck = 0;
  async function check() {
    if (checking || window.__inLiveGame || document.hidden || Date.now()-lastCheck < 60000) return;
    checking = true;
    lastCheck = Date.now();
    try {
      const info = await AppUpdate.getAppUpdateInfo();
      if (window.__inLiveGame || document.hidden || info.updateAvailability !== AppUpdateAvailability.UPDATE_AVAILABLE) return;
      const version = info.availableVersionCode || info.availableVersionName;
      if (!version || offered === version) return;
      if (Capacitor.getPlatform() === 'android') {
        offered = version;
        if (info.immediateUpdateAllowed) await AppUpdate.performImmediateUpdate();
        else if (window.confirm('גרסה חדשה זמינה. לפתוח את Google Play לעדכון?')) await AppUpdate.openAppStore();
      } else {
        const result = await CapacitorHttp.get({url:'https://itunes.apple.com/lookup',params:{bundleId:'com.orizis.rummikube'}});
        const record = result.data?.results?.find(item=>item.bundleId==='com.orizis.rummikube');
        if (!record?.trackId || document.hidden || window.__inLiveGame) return;
        offered = version;
        if (window.confirm('גרסה חדשה זמינה. לפתוח את App Store לעדכון?')) await AppUpdate.openAppStore({appId:String(record.trackId)});
      }
    } catch {
      // Offline launches and sideloaded testing builds can still enter the game.
    } finally {checking=false;}
  }
  window.__rkCheckUpdate = check;
  window.addEventListener('DOMContentLoaded',check,{once:true});
  document.addEventListener('visibilitychange',()=>{if (!document.hidden) check();});
}
