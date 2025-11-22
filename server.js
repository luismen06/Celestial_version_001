const express = require('express');
const mysql = require('mysql2');
const cors = require('cors');
const path = require('path');

const app = express();
const PORT = 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const db = mysql.createConnection({
    host: 'localhost',
    user: 'root',      
    password: 'Luismen5604@',      
    database: 'celestial_db'
});

db.connect(err => {
    if (err) console.error('❌ Error MySQL:', err);
    else console.log('✅ Conectado a Celestial DB');
});

// ==========================================
// API ENDPOINTS
// ==========================================

// --- MAESTROS ---
app.get('/api/modelos', (req, res) => {
    db.query('SELECT * FROM modelo_cofres', (err, results) => res.json(err ? [] : results));
});
app.get('/api/etapas', (req, res) => {
    db.query('SELECT * FROM etapas ORDER BY id_etapa ASC', (err, results) => res.json(err ? [] : results));
});
app.get('/api/proveedores', (req, res) => {
    db.query('SELECT * FROM proveedores', (err, results) => res.json(err ? [] : results));
});
app.get('/api/trabajadores', (req, res) => {
    db.query('SELECT * FROM trabajadores WHERE activo = TRUE', (err, results) => res.json(err ? [] : results));
});

// --- RECETAS (NUEVO MODULO) ---
app.get('/api/recetas/:idModelo', (req, res) => {
    const sql = `
        SELECT r.id_receta, m.nombre as materia, m.unidad_base, r.cantidad_estimada 
        FROM recetas_cofre r
        JOIN materias_primas m ON r.id_materia = m.id_materia
        WHERE r.id_modelo = ?
    `;
    db.query(sql, [req.params.idModelo], (err, results) => {
        if (err) return res.status(500).json(err);
        res.json(results);
    });
});

app.post('/api/recetas', (req, res) => {
    const { id_modelo, id_materia, cantidad } = req.body;
    const sql = 'INSERT INTO recetas_cofre (id_modelo, id_materia, cantidad_estimada) VALUES (?, ?, ?)';
    db.query(sql, [id_modelo, id_materia, cantidad], (err, result) => {
        if (err) return res.status(500).json(err);
        res.json({ message: 'Ingrediente agregado a la receta' });
    });
});

app.delete('/api/recetas/:id', (req, res) => {
    db.query('DELETE FROM recetas_cofre WHERE id_receta = ?', [req.params.id], (err) => {
        if (err) return res.status(500).json(err);
        res.json({ message: 'Eliminado' });
    });
});

// --- INVENTARIO ---
app.get('/api/inventario', (req, res) => {
    db.query('SELECT * FROM materias_primas', (err, results) => res.json(err ? [] : results));
});

app.post('/api/inventario', (req, res) => {
    const { nombre, unidad_base, presentacion_compra, contenido_por_presentacion, nivel_minimo_base } = req.body;
    const sql = `INSERT INTO materias_primas (nombre, unidad_base, presentacion_compra, contenido_por_presentacion, nivel_minimo_base) VALUES (?, ?, ?, ?, ?)`;
    db.query(sql, [nombre, unidad_base, presentacion_compra, contenido_por_presentacion, nivel_minimo_base], (err, result) => {
        res.json({ message: 'Guardado', id: result?.insertId });
    });
});

// --- ENTRADAS ---
app.get('/api/entradas', (req, res) => {
    const sql = `SELECT e.id_entrada, m.nombre as materia, p.nombre as proveedor, e.cantidad_presentacion_comprada as cantidad, e.costo_total_compra as costo, e.fecha FROM entradas e JOIN materias_primas m ON e.id_materia = m.id_materia JOIN proveedores p ON e.id_proveedor = p.id_proveedor ORDER BY e.fecha DESC`;
    db.query(sql, (err, results) => res.json(err ? [] : results));
});

app.post('/api/entradas', (req, res) => {
    const { id_materia, id_proveedor, cantidad, costo } = req.body;
    db.query('SELECT contenido_por_presentacion FROM materias_primas WHERE id_materia = ?', [id_materia], (err, results) => {
        if (err || results.length === 0) return res.status(500).json({ error: 'Material no existe' });
        const totalBase = cantidad * results[0].contenido_por_presentacion;
        db.query(`INSERT INTO entradas (id_materia, id_proveedor, cantidad_presentacion_comprada, cantidad_base_total, costo_total_compra) VALUES (?, ?, ?, ?, ?)`, [id_materia, id_proveedor, cantidad, totalBase, costo], (err2) => {
            if (err2) return res.status(500).json(err2);
            db.query('UPDATE materias_primas SET cantidad_total_base = cantidad_total_base + ? WHERE id_materia = ?', [totalBase, id_materia], () => {
                res.json({ message: 'Entrada exitosa' });
            });
        });
    });
});

// --- PRODUCCIÓN (CON DESCUENTO AUTOMÁTICO DE RECETA) ---
app.get('/api/produccion', (req, res) => {
    const sql = `SELECT c.id_cofre, m.nombre as modelo, e.nombre as etapa, c.id_etapa_actual, c.estado, c.fecha_comienzo FROM cofres c LEFT JOIN modelo_cofres m ON c.id_modelo = m.id_modelo LEFT JOIN etapas e ON c.id_etapa_actual = e.id_etapa ORDER BY c.id_cofre DESC`;
    db.query(sql, (err, results) => res.json(err ? [] : results));
});

app.post('/api/produccion', (req, res) => {
    const { id_modelo } = req.body;
    
    // 1. Obtener etapa inicial
    db.query('SELECT id_etapa FROM etapas ORDER BY id_etapa ASC LIMIT 1', (err, results) => {
        const id_etapa = results[0]?.id_etapa || 1;
        
        // 2. Crear el Cofre
        db.query(`INSERT INTO cofres (id_modelo, id_etapa_actual, estado) VALUES (?, ?, 'En Proceso')`, [id_modelo, id_etapa], (err2, resultCofre) => {
            if (err2) return res.status(500).json(err2);
            const idNuevoCofre = resultCofre.insertId;

            // 3. ¡MAGIA! Buscar la Receta y Descontar Automáticamente
            const sqlReceta = 'SELECT id_materia, cantidad_estimada FROM recetas_cofre WHERE id_modelo = ?';
            db.query(sqlReceta, [id_modelo], (errReceta, ingredientes) => {
                if (!errReceta && ingredientes.length > 0) {
                    ingredientes.forEach(ing => {
                        // Registrar Salida Automática
                        const sqlSalida = `INSERT INTO salidas (id_materia, id_cofre, cantidad_base_usada, tipo_salida) VALUES (?, ?, ?, 'Produccion (Receta)')`;
                        db.query(sqlSalida, [ing.id_materia, idNuevoCofre, ing.cantidad_estimada]);
                        
                        // Restar del Inventario
                        const sqlUpdateStock = 'UPDATE materias_primas SET cantidad_total_base = cantidad_total_base - ? WHERE id_materia = ?';
                        db.query(sqlUpdateStock, [ing.cantidad_estimada, ing.id_materia]);
                    });
                    console.log(`✅ Receta aplicada para cofre #${idNuevoCofre}: ${ingredientes.length} ingredientes descontados.`);
                }
            });

            res.json({ message: 'Orden creada y receta aplicada', id: idNuevoCofre });
        });
    });
});

// --- AVANZAR ---
app.post('/api/avanzar', (req, res) => {
    const { id_cofre, id_etapa_nueva, id_trabajador } = req.body;
    db.query('UPDATE cofres SET id_etapa_actual = ? WHERE id_cofre = ?', [id_etapa_nueva, id_cofre], (err) => {
        if (err) return res.status(500).json(err);
        db.query(`INSERT INTO historial_produccion (id_cofre, id_etapa, id_trabajador) VALUES (?, ?, ?)`, [id_cofre, id_etapa_nueva, id_trabajador]);
        res.json({ message: 'Avanzado' });
    });
});

// --- SALIDAS MANUALES ---
app.get('/api/salidas', (req, res) => {
    const sql = `SELECT s.id_salida, m.nombre as materia, m.unidad_base, c.id_cofre, s.cantidad_base_usada, s.tipo_salida, s.fecha FROM salidas s JOIN materias_primas m ON s.id_materia = m.id_materia LEFT JOIN cofres c ON s.id_cofre = c.id_cofre ORDER BY s.fecha DESC`;
    db.query(sql, (err, results) => res.json(err ? [] : results));
});

app.post('/api/salidas', (req, res) => {
    const { id_materia, id_cofre, cantidad, tipo } = req.body;
    db.query('SELECT cantidad_total_base FROM materias_primas WHERE id_materia = ?', [id_materia], (err, results) => {
        if (err || results.length === 0) return res.status(500).json({ error: 'Material error' });
        if (results[0].cantidad_total_base < cantidad) return res.status(400).json({ error: 'Stock insuficiente' });

        db.query(`INSERT INTO salidas (id_materia, id_cofre, cantidad_base_usada, tipo_salida) VALUES (?, ?, ?, ?)`, [id_materia, id_cofre || null, cantidad, tipo], (err2) => {
            if(err2) return res.status(500).json(err2);
            db.query('UPDATE materias_primas SET cantidad_total_base = cantidad_total_base - ? WHERE id_materia = ?', [cantidad, id_materia], () => {
                res.json({ message: 'Salida ok' });
            });
        });
    });
});

app.listen(PORT, () => { console.log(`🚀 Servidor en http://localhost:${PORT}`); });