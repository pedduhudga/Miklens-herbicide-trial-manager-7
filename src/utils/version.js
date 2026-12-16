/**
 * Miklens Herbicide Trial Manager — Version & Build Configuration
 */
export const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'v7.5.0';
export const BUILD_COMMIT = typeof __BUILD_COMMIT__ !== 'undefined' ? __BUILD_COMMIT__ : 'dev';
export const BUILD_DATE = typeof __BUILD_DATE__ !== 'undefined' ? __BUILD_DATE__ : new Date().toISOString().split('T')[0];
export const SOFTWARE_BUILD_ID = `${APP_VERSION} (build ${BUILD_COMMIT})`;
