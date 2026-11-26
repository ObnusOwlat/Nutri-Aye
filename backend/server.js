// Nutri Aye backend entry point
const { app } = require('./src/app');
const { db } = require('./src/db/connection');
const { logger } = require('./src/lib/logger');
const { PORT, HOST, DB_PATH } = require('./src/config');
const { startDailyBackups } = require('./src/backup/daily');
const { startSeatLimitTimer } = require('./src/repos/seat-limit');

function startServer() {
    return app.listen(PORT, HOST, () => {
        logger.info(`Nutri Aye en http://${HOST}:${PORT} (base de datos: ${DB_PATH})`);
    });
}

function shutdown() {
    db.close();
    process.exit(0);
}

// Server + daily copies; `npm start` and the Windows launcher (installer/launcher.js)
function main() {
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    startDailyBackups();
    // Licencias: the seats of each consultorio are applied hourly (notice dates that fall due)
    startSeatLimitTimer();
    // Reminders run only where the server has the Web Push keys (see push/sender.js)
    if (require('./src/push/sender').isConfigured()) require('./src/push/scheduler').start();
    return startServer();
}

if (require.main === module) main();

module.exports = { app, db, startServer, main };
