/**
 * El pool REAL (config/database) ya viene instrumentado: una consulta lenta y la de una transacción
 * (enTransaccion usa getConnection) quedan registradas. Contra MySQL real; se salta sin base (RUN_DB_TESTS=1).
 */
const corre = process.env.RUN_DB_TESTS === '1';
const d = corre ? describe : describe.skip;

d('medición sobre el pool real (MySQL)', () => {
  let pool, warn;
  beforeAll(() => {
    process.env.SQL_LENTA_MS = '100';
    warn = jest.spyOn(require('../../utils/logger'), 'warn').mockImplementation(() => {});
    ({ pool } = require('../../config/database'));
  });
  afterAll(async () => { warn.mockRestore(); delete process.env.SQL_LENTA_MS; await pool.end(); });

  test('SLEEP(0.25) por el pool se registra; SELECT 1 no', async () => {
    await pool.query('SELECT 1');
    expect(warn).not.toHaveBeenCalled();
    await pool.query('SELECT SLEEP(0.25) AS dormido');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/^\[SQL lenta\] \d+ms filas=1 :: SELECT SLEEP\(0\.25\) AS dormido$/);
  });

  test('la consulta lenta dentro de una transacción también se registra', async () => {
    warn.mockClear();
    const { enTransaccion } = require('../../utils/enTransaccion');
    await enTransaccion((conn) => conn.query('SELECT SLEEP(0.25)'));
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
