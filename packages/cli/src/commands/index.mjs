import init from './init.mjs';
import industries from './industries.mjs';
import install from './install.mjs';
import sync from './sync.mjs';
import doctor from './doctor.mjs';
import validate from './validate.mjs';
import evalCmd from './eval.mjs';
import update from './update.mjs';
import uninstall from './uninstall.mjs';
import { registryScan, registryValidate } from './registry.mjs';
import skillValidate from './skill-validate.mjs';
import packExport from './pack-export.mjs';
import demo from './demo.mjs';
import approvals from './approvals.mjs';
import runs from './runs.mjs';
import controlCenter from './control-center.mjs';

export const COMMANDS = [init, industries, install, sync, doctor, validate, evalCmd, update, uninstall, registryScan, registryValidate, skillValidate, packExport, controlCenter, demo, ...approvals, ...runs];
