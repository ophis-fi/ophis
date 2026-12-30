'use strict';

// Webpack and Docusaurus still load html-minifier-terser through require().
// Use the maintained, patched HTML Minifier and bridge its ESM-only export.
// All inspected consumers already await the minify method.
exports.minify = async (html, options) => {
  const { minify } = await import('html-minifier');
  return minify(html, options);
};
