import sql from 'mssql';

/** Directory backed by SQL Server (stored procedure). */
export function createSqlDirectory(getConfig: () => { procedure: string }) {
  const run = async (user: string | null) => {
    const pool = await sql.connect(process.env.SQL_URL as string);
    const req = pool.request();
    req.input('user', user);
    return req.execute(getConfig().procedure);
  };
  const readList = async (user: string | null) => (await run(user)).recordset.map((r: { id: string }) => r.id);

  return {
    async listActFor(user: string | null) { return readList(user); },
    async canActFor(user: string | null) { return (await readList(user)).length > 0; },
  };
}
