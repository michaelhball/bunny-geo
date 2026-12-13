// Browsers that show the raster favicon in place of the SVG one get the file drawn for the
// browser's theme: a dark blue bunny in a light theme and a white one in a dark theme. The SVG
// favicon follows the theme itself.
const dark = matchMedia("(prefers-color-scheme: dark)");
const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"][href^="/favicon.ico"]');
const light = icon?.getAttribute("href");
function follow() {
  if (icon && light) icon.setAttribute("href", dark.matches ? light.replace("/favicon.ico", "/favicon-dark.ico") : light);
}
follow();
dark.addEventListener("change", follow);
