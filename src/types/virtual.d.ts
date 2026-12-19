declare module 'virtual:page-script' {
  /** 构建时由 scripts/build-main.mjs 注入的页面脚本（IIFE 字符串）。 */
  const code: string;
  export default code;
}
