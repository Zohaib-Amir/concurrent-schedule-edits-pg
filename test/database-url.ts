// docker-compose.yml sets this for the test container.
export const databaseUrl = process.env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/schedule';
