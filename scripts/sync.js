// Takes the contract from Agenda's repository (the folder given, ../agenda
// by default): api/openapi.json is Agenda's, and this package carries it as
// it is.
import { copyFileSync } from 'node:fs';
import { join } from 'node:path';

const agenda = process.argv[2] ?? '../agenda';

copyFileSync(join(agenda, 'api/openapi.json'), 'openapi.json');
