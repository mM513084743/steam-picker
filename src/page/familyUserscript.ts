/** 油猴（Tampermonkey / Violentmonkey）脚本入口：在商店页右下角加一个导出按钮。 */
import { runExporter } from './exporterCore';

const BUTTON_ID = 'steam-picker-export-button';

function addButton(): void {
  if (location.hostname !== 'store.steampowered.com') return;
  if (document.getElementById(BUTTON_ID)) return;
  const button = document.createElement('button');
  button.id = BUTTON_ID;
  button.type = 'button';
  button.textContent = '导出 Steam 游戏库';
  button.title = '导出 Steam 家庭共享的游戏清单给 Steam 游戏抽选器';
  button.style.cssText =
    'position:fixed;right:20px;bottom:20px;z-index:2147483646;padding:11px 18px;border-radius:999px;border:1px solid rgba(102,192,244,.7);background:linear-gradient(135deg,#0f2538,#143b5a);color:#cfeeff;font:600 14px "Microsoft YaHei UI","Segoe UI",sans-serif;cursor:pointer;box-shadow:0 8px 28px rgba(0,0,0,.45);';
  button.addEventListener('click', () => {
    void runExporter();
  });
  document.body.appendChild(button);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', addButton);
} else {
  addButton();
}
