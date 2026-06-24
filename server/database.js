const { Pool } = require('pg');
const bcrypt = require('bcrypt');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/certiweb',
  // Render requires SSL for external connections
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: false } : false
});

async function initDB() {
  try {
    // Tabla de usuarios
    await pool.query(`CREATE TABLE IF NOT EXISTS usuarios (
        id SERIAL PRIMARY KEY,
        username VARCHAR(255) UNIQUE,
        password TEXT,
        email VARCHAR(255) UNIQUE,
        fecha_registro TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`);

    // Tabla de exámenes completados
    await pool.query(`CREATE TABLE IF NOT EXISTS examenes_completados (
        id SERIAL PRIMARY KEY,
        usuario_id INTEGER REFERENCES usuarios(id),
        examen_id VARCHAR(255),
        puntuacion INTEGER,
        fecha TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`);

    // Tabla de certificados
    await pool.query(`CREATE TABLE IF NOT EXISTS certificados (
        id SERIAL PRIMARY KEY,
        usuario_id INTEGER REFERENCES usuarios(id),
        examen_id VARCHAR(255),
        fecha_emision TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        codigo_verificacion VARCHAR(255) UNIQUE
    )`);

    // Tabla de contactos enviados desde el formulario
    await pool.query(`CREATE TABLE IF NOT EXISTS contactos (
        id SERIAL PRIMARY KEY,
        nombre VARCHAR(255),
        email VARCHAR(255),
        asunto VARCHAR(255),
        mensaje TEXT,
        fecha_preferida TIMESTAMP,
        fecha_envio TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`);

    // Tabla de suscriptores al newsletter
    await pool.query(`CREATE TABLE IF NOT EXISTS newsletter_subscribers (
        id SERIAL PRIMARY KEY,
        email VARCHAR(255) UNIQUE,
        fecha_registro TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`);

    // Insertar usuarios predefinidos si no existen
    const usuariosPredefinidos = [
        {
            username: 'octavio',
            password: 'Admin_123!',
            email: 'octavio@certiwebs.com'
        },
        {
            username: 'usuario_demo',
            password: 'Demo_123!',
            email: 'demo@certiwebs.com'
        },
        {
            username: 'Administrador',
            password: 'Admin_1234!',
            email: 'admin@certiwebs.com'
        }
    ];

    for (const usuario of usuariosPredefinidos) {
        const { rows } = await pool.query('SELECT id FROM usuarios WHERE username = $1', [usuario.username]);
        if (rows.length === 0) {
            try {
                const hashedPassword = await bcrypt.hash(usuario.password, 10);
                await pool.query(
                    'INSERT INTO usuarios (username, password, email) VALUES ($1, $2, $3)',
                    [usuario.username, hashedPassword, usuario.email]
                );
                console.log(`Usuario predefinido creado: ${usuario.username}`);
            } catch (hashErr) {
                console.error('Error hashing password:', hashErr);
            }
        } else {
            console.log(`Usuario predefinido ya existe: ${usuario.username}`);
        }
    }
  } catch (err) {
    console.error('Error inicializando la base de datos:', err);
  }
}

initDB();

module.exports = pool;
