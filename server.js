const express = require('express');
const bodyParser = require('body-parser');
const db = require('./server/database');
const nodemailer = require('nodemailer');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { body, validationResult } = require('express-validator');
require('dotenv').config();
const path = require('path');

const app = express();

const JWT_SECRET = process.env.JWT_SECRET || 'super_secret_key_change_me';
const ADMIN_KEY = process.env.ADMIN_KEY || 'admin1234';



function verificarToken(req, res, next) {
    const authHeader = req.headers['authorization'];
    if (!authHeader) {
        return res.status(401).json({ error: 'Acceso denegado. Token no proporcionado.' });
    }
    const token = authHeader.split(' ')[1];
    if (!token) {
        return res.status(401).json({ error: 'Acceso denegado. Formato de token inválido.' });
    }

    try {
        const decoded = jwt.verify(token, JWT_SECRET);
        req.usuario = decoded;
        next();
    } catch (error) {
        return res.status(401).json({ error: 'Token inválido o expirado.' });
    }
}

// Middleware
app.use(bodyParser.json({ limit: '10mb' }));
app.use(bodyParser.urlencoded({ extended: true, limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.use((req, res, next) => {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
    if (req.method === 'OPTIONS') {
        return res.sendStatus(200);
    }
    next();
});

const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: process.env.SMTP_PORT ? Number(process.env.SMTP_PORT) : undefined,
    secure: process.env.SMTP_SECURE === 'true',
    auth: process.env.SMTP_USER ? {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS
    } : undefined
});

const manejarErroresValidacion = (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
        return res.status(400).json({ error: 'Errores de validación', detalles: errors.array() });
    }
    next();
};

app.post('/api/registro', [
    body('username').trim().isLength({ min: 3, max: 50 }).withMessage('El usuario debe tener entre 3 y 50 caracteres').matches(/^[a-zA-Z0-9_ ]+$/).withMessage('El usuario solo puede contener letras, números, guiones bajos y espacios').escape(),
    body('email').trim().isEmail().withMessage('Debe ser un email válido').normalizeEmail(),
    body('password').isLength({ min: 6 }).withMessage('La contraseña debe tener al menos 6 caracteres'),
    manejarErroresValidacion
], async (req, res) => {
    const { username, password, email } = req.body;
    try {
        const hashed = await bcrypt.hash(password, 10);
        const { rows } = await db.query(
            'INSERT INTO usuarios (username, password, email) VALUES ($1, $2, $3) RETURNING id',
            [username, hashed, email]
        );
        const newId = rows[0].id;
        const token = jwt.sign({ id: newId, username }, JWT_SECRET, { expiresIn: '24h' });
        res.json({ id: newId, username, email, token });
    } catch (e) {
        if (e.code === '23505') { // Postgres unique constraint violation
            res.status(409).json({ error: 'El usuario o email ya existe' });
        } else {
            console.error(e);
            res.status(500).json({ error: 'Error interno del servidor' });
        }
    }
});

app.post('/api/login', [
    body('email').trim().isEmail().withMessage('El email es requerido').normalizeEmail(),
    body('password').notEmpty().withMessage('La contraseña es requerida'),
    manejarErroresValidacion
], async (req, res) => {
    const { email, password } = req.body;
    try {
        const { rows } = await db.query('SELECT id, username, password FROM usuarios WHERE email = $1', [email]);
        if (rows.length === 0) {
            return res.status(401).json({ error: 'Credenciales inválidas' });
        }
        const row = rows[0];
        bcrypt.compare(password, row.password, (bcryptErr, same) => {
            if (bcryptErr) {
                return res.status(500).json({ error: 'Error en la autenticación' });
            }
            if (same) {
                const token = jwt.sign({ id: row.id, username: row.username }, JWT_SECRET, { expiresIn: '24h' });
                res.json({ id: row.id, username: row.username, token });
            } else {
                res.status(401).json({ error: 'Credenciales inválidas' });
            }
        });
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Error en la base de datos' });
    }
});

app.post('/api/examenes', verificarToken, [
    body('usuario_id').isInt().withMessage('ID de usuario inválido'),
    body('examen_id').trim().notEmpty().withMessage('ID de examen requerido').escape(),
    body('puntuacion').isInt({ min: 0, max: 100 }).withMessage('Puntuación inválida'),
    manejarErroresValidacion
], async (req, res) => {
    const { usuario_id, examen_id, puntuacion } = req.body;
    const userIdNum = parseInt(usuario_id, 10);

    // Check if the token's user is the same as the body's user_id
    if (req.usuario.id !== userIdNum) {
        return res.status(403).json({ error: 'No tienes permiso para guardar este examen' });
    }

    try {
        const { rows } = await db.query(
            'INSERT INTO examenes_completados (usuario_id, examen_id, puntuacion) VALUES ($1, $2, $3) RETURNING id',
            [userIdNum, examen_id, puntuacion]
        );
        res.json({ id: rows[0].id, mensaje: 'Resultado guardado exitosamente' });
    } catch (err) {
        console.error(err);
        return res.status(400).json({ error: 'Error al guardar resultado' });
    }
});

app.post('/api/contact', [
    body('name').trim().notEmpty().withMessage('Nombre es requerido').escape(),
    body('email').trim().isEmail().withMessage('Email inválido').normalizeEmail(),
    body('subject').optional().trim().escape(),
    body('message').trim().notEmpty().withMessage('Mensaje es requerido').escape(),
    manejarErroresValidacion
], async (req, res) => {
    const { name, email, subject, message } = req.body;
    const cleanSubject = subject || 'Sin asunto';

    try {
        const { rows } = await db.query(
            'INSERT INTO contactos (nombre, email, asunto, mensaje, fecha_envio) VALUES ($1, $2, $3, $4, NOW()) RETURNING id',
            [name, email, cleanSubject, message]
        );
        const lastID = rows[0].id;
        
        const mailOptions = {
            from: process.env.SMTP_FROM || 'no-reply@certiwebs.local',
            to: process.env.CONTACT_RECIPIENT || 'octaarami@gmail.com',
            subject: `Nuevo mensaje de contacto - ${cleanSubject}`,
            text: `Has recibido un nuevo mensaje de contacto:\n\nNombre: ${name}\nEmail: ${email}\nAsunto: ${cleanSubject}\n\nMensaje:\n${message}`
        };

        if (process.env.SMTP_HOST && process.env.SMTP_USER) {
            transporter.sendMail(mailOptions, (mailErr, info) => {
                if (mailErr) {
                    return res.json({ id: lastID, warning: 'Contacto guardado, fallo al enviar correo' });
                }
                res.json({ id: lastID });
            });
        } else {
            res.json({ id: lastID, info: 'Contacto guardado. SMTP no configurado, no se envió correo.' });
        }
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Error al guardar contacto' });
    }
});

app.post('/api/newsletter', [
    body('email').trim().isEmail().withMessage('Debe ser un email válido').normalizeEmail(),
    manejarErroresValidacion
], async (req, res) => {
    const { email } = req.body;
    try {
        const { rows } = await db.query('INSERT INTO newsletter_subscribers (email) VALUES ($1) RETURNING id', [email]);
        res.json({ id: rows[0].id, mensaje: '¡Suscripción al newsletter registrada con éxito!' });
    } catch (err) {
        if (err.code === '23505') { // Postgres unique constraint violation
            return res.status(409).json({ error: 'Este correo ya está suscrito.' });
        }
        console.error(err);
        return res.status(500).json({ error: 'Error al registrar suscripción.' });
    }
});

app.get('/api/certificados/:usuario_id', verificarToken, async (req, res) => {
    const usuario_id = parseInt(req.params.usuario_id);
    if (req.usuario.id !== usuario_id) {
        return res.status(403).json({ error: 'No autorizado' });
    }
    try {
        const { rows } = await db.query('SELECT * FROM certificados WHERE usuario_id = $1', [usuario_id]);
        res.json(rows);
    } catch (err) {
        console.error(err);
        return res.status(400).json({ error: 'Error al obtener certificados' });
    }
});

app.get('/api/examenes/:usuario_id', verificarToken, async (req, res) => {
    const usuario_id = parseInt(req.params.usuario_id);
    if (req.usuario.id !== usuario_id) {
        return res.status(403).json({ error: 'No autorizado' });
    }
    try {
        const { rows } = await db.query('SELECT * FROM examenes_completados WHERE usuario_id = $1 ORDER BY fecha DESC', [usuario_id]);
        res.json(rows);
    } catch (err) {
        console.error(err);
        return res.status(400).json({ error: 'Error al obtener historial' });
    }
});

app.post('/api/certificados', verificarToken, [
    body('usuario_id').isInt().withMessage('ID de usuario inválido'),
    body('examen_id').trim().notEmpty().withMessage('ID de examen requerido').escape(),
    manejarErroresValidacion
], async (req, res) => {
    const { usuario_id, examen_id } = req.body;

    if (req.usuario.id !== usuario_id) {
        return res.status(403).json({ error: 'No autorizado' });
    }

    const codigo = `CERT-${examen_id.toUpperCase()}-${Date.now()}`;
    try {
        const { rows } = await db.query(
            'INSERT INTO certificados (usuario_id, examen_id, codigo_verificacion) VALUES ($1, $2, $3) RETURNING id',
            [usuario_id, examen_id, codigo]
        );
        res.json({ id: rows[0].id, codigo_verificacion: codigo, mensaje: 'Certificado creado exitosamente' });
    } catch (err) {
        console.error(err);
        return res.status(400).json({ error: 'Error al crear certificado' });
    }
});



app.use((err, req, res, next) => {
    console.error('Error global:', err);
    if (process.env.NODE_ENV === 'production') {
        res.status(500).json({ error: 'Error interno del servidor' });
    } else {
        res.status(500).json({ error: 'Error interno del servidor', details: err.message });
    }
});

app.use((req, res) => {
    res.status(404).json({ error: 'Ruta no encontrada' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log('Servidor CertiWebs iniciado correctamente en el puerto ' + PORT);
});