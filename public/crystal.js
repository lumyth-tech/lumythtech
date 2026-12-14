/* Lumyth small marks: every <svg data-mark> on a page becomes the moth (shapes from tools/brand.mjs). */
(function () {
  'use strict';
  var MOTH = "<g fill=\"currentColor\"><path d=\"M206 170C230 122 296 72 350 62c17-3 22 11 14 30-13 31-42 66-82 88-25 13-54 17-76 16Z\"/><path d=\"M206 205c30 1 66 9 80 31 10 16 2 34-14 50-14 14-20 34-18 64 1 12-7 16-13 6-10-20-14-56-22-86-5-22-11-43-13-65Z\" opacity=\".7\"/><g transform=\"translate(400 0) scale(-1 1)\"><path d=\"M206 170C230 122 296 72 350 62c17-3 22 11 14 30-13 31-42 66-82 88-25 13-54 17-76 16Z\"/><path d=\"M206 205c30 1 66 9 80 31 10 16 2 34-14 50-14 14-20 34-18 64 1 12-7 16-13 6-10-20-14-56-22-86-5-22-11-43-13-65Z\" opacity=\".7\"/></g></g><rect x=\"193\" y=\"160\" width=\"14\" height=\"124\" rx=\"7\" fill=\"#b794ff\"/><g fill=\"none\" stroke=\"#b794ff\" stroke-width=\"7\" stroke-linecap=\"round\"><path d=\"M197 164C190 138 178 116 160 102\"/><path d=\"M203 164C210 138 222 116 240 102\"/></g>";
  function drawMarks() {
    document.querySelectorAll('svg[data-mark]').forEach(function (svg) {
      if (svg.childNodes.length) return;
      svg.setAttribute('viewBox', '26 50 348 324');
      svg.innerHTML = MOTH;
    });
  }
  window.Crystal = { drawMarks: drawMarks };
})();
