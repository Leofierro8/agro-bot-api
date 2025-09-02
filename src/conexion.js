// conexion.js
const { createClient } = require('@libsql/client');

// Configuración de Turso
const TURSO_URL = 'libsql://agro-bot-leofierro8.aws-ap-northeast-1.turso.io';
const AUTH_TOKEN = 'eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9.eyJhIjoicnciLCJpYXQiOjE3NTQ4MzU4NTIsImlkIjoiZjEzM2U1OTgtYTM5ZC00OWQ5LTlmYTktYmZmNzQ4OWE4MDUxIiwicmlkIjoiNGE4OGM3YjctNzQ0Zi00OWYxLWI4MzctOTEyZTM3NjczZGFhIn0.s9HIWulctra7ic1nRfyBgnXbap7QYn9arcqe7z_uRo45DCSNnqQ8tkBSG-HlRXXTDRFzAwlIMotFGupeXwr3BA';

const client = createClient({
    url: TURSO_URL,
    authToken: AUTH_TOKEN,
});

async function ejecutarConsulta(query, params = []) {
    try {
        // Convertir todos los parámetros a tipos compatibles
        const processedParams = params.map(param => {
            if (param === null || param === undefined) {
                return null;
            }
            if (typeof param === 'boolean') {
                return param ? 1 : 0;
            }
            if (typeof param === 'number' || typeof param === 'string') {
                return param;
            }
            // Para otros tipos, convertir a string
            return String(param);
        });

        const result = await client.execute({
            sql: query,
            args: processedParams
        });

        // Para operaciones INSERT, UPDATE, DELETE, retornar el objeto completo
        // Para SELECT, retornar solo las filas
        if (query.trim().toLowerCase().startsWith('insert') || 
            query.trim().toLowerCase().startsWith('update') || 
            query.trim().toLowerCase().startsWith('delete')) {
            return {
                rows: result.rows,
                lastInsertRowid: result.lastInsertRowid,
                changes: result.changes,
                affectedRows: result.changes // Alias para compatibilidad
            };
        }
        
        // Para SELECT y otras consultas, retornar solo las filas
        return result.rows;
    } catch (error) {
        console.error('Error en la consulta a Turso:', error.message);
        console.error('Query:', query);
        console.error('Params:', params);
        throw new Error('Error en la base de datos');
    }
}

module.exports = {
    ejecutarConsulta
};