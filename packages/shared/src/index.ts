/**
 * Product identity shared by the API, web app and documentation.
 * Dependency-free constants live at the root entry so the web bundle does not
 * pull in Zod; schemas, DTO types and domain rules use dedicated subpath
 * exports (e.g. `@devtrack/shared/auth`).
 */
export const APP_NAME = 'DevTrack';
export const APP_VERSION = '0.1.0';
export const API_PREFIX = '/api';
