import { backup } from './docker-db'

const file = backup()
console.log(file ? `Backup saved: ${file}\nCopy it to a pen drive or another computer.` : 'BACKUP FAILED. Is Docker running?')
process.exitCode = file ? 0 : 1
