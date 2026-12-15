import fs from 'node:fs';
import { writeJSON } from '../core.js';
import type { BuildReport } from './types.js';
/** Readers always see the previous or current complete report. */
export function saveBuildReport(file: string, report: BuildReport): void {
    const temporary = file + '.tmp';
    try {
        writeJSON(temporary, report);
        fs.renameSync(temporary, file);
    }
    finally {
        if (fs.existsSync(temporary))
            fs.rmSync(temporary);
    }
}
