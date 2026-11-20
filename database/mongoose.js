/**
 * Shared Mongoose & Bcrypt Singleton Loader for Database Models
 *
 * Why this file exists:
 * Because `database/models/` lives in its own top-level folder separate from
 * `backend/node_modules/`, a plain `require('mongoose')` inside `database/models/`
 * would not find `backend/node_modules/mongoose`.
 *
 * Loading `mongoose` from `backend/node_modules/mongoose` first ensures that
 * `backend/src/config/db.js` and every model in `database/models/` share the
 * EXACT SAME Mongoose connection singleton.
 */

const path = require('path');

function loadBackendModule(moduleName) {
  const backendModulePath = path.resolve(__dirname, '../backend/node_modules', moduleName);
  try {
    return require(backendModulePath);
  } catch (err) {
    return require(moduleName);
  }
}

const mongoose = loadBackendModule('mongoose');
const bcrypt = loadBackendModule('bcryptjs');

module.exports = {
  mongoose,
  bcrypt,
};
