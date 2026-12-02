import { config } from 'dotenv'
import { defineConfig } from 'drizzle-kit'

config({ path: ['.env.local', '.env'] })

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is not set')
}

export default defineConfig({
  out: './drizzle',
  schema: './src/db/schema.ts',
  dialect: 'postgresql',
  // Las tablas viven en el esquema `asistencia`; sin esto drizzle-kit solo mira `public`.
  schemaFilter: ['asistencia'],
  dbCredentials: {
    url: process.env.DATABASE_URL,
  },
})
