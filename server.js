const express = require("express");
const path = require("path");
const { spawn } = require("child_process");

const app = express();
const PORT = process.env.PORT || 3010;

// -----------------------------------------------------
// Middleware
// -----------------------------------------------------
app.use(express.json()); // <- NECESARIO para leer req.body JSON

// Servir carpeta public
app.use(express.static(path.join(__dirname, "public")));

// -----------------------------------------------------
// API: Generar raster desde Python
// -----------------------------------------------------
app.post("/api/generar_raster", (req, res) => {
    const fuentes = req.body.fuentes || [];

    console.log("📥 [API] Fuentes recibidas:", fuentes);

    // Ejecutar script Python enviando el array como argumento JSON
    const py = spawn("python3", [
        path.join(__dirname, "backend_python/acustica_service.py"),
        JSON.stringify(fuentes)
    ]);

    py.stdout.on("data", (data) => {
        console.log("🐍 Python:", data.toString());
    });

    py.stderr.on("data", (data) => {
        console.error("❗ Python Error:", data.toString());
    });

    py.on("close", (code) => {
        console.log("🎯 Python finalizó con código:", code);
        res.json({ ok: code === 0 });
    });
});

// -----------------------------------------------------
// Iniciar servidor
// -----------------------------------------------------
app.listen(PORT, () => {
    console.log(`🚀 Servidor escuchando en http://localhost:${PORT}`);
});