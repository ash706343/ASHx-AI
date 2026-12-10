import React, { useState } from "react";
import { SOUND_PRESETS, alarmEngine } from "../utils/alarmManager";

export default function Settings({ theme, setTheme, language, setLanguage, t }) {
    const themes = [
        { id: 'dark', name: 'Dark Mode', color: '#0d1117' },
        { id: 'light', name: 'Light Mode', color: '#f8fafc', border: '#cbd5e1' },
        { id: 'ocean', name: 'Ocean Depth', color: '#083344' },
        { id: 'neon', name: 'Neon Cyberpunk', color: '#2e0219' },
        { id: 'solar', name: 'Solar Yellow', color: '#fefce8', border: '#fef08a' }
    ];

    const [selectedSound, setSelectedSound] = useState(() => alarmEngine.getSoundType());

    const handleSelectSound = (soundId) => {
        setSelectedSound(soundId);
        alarmEngine.setSoundType(soundId);
    };

    const handlePreviewSound = (e, soundId) => {
        e.stopPropagation();
        alarmEngine.previewSound(soundId);
    };

    const handleLanguageChange = (e) => {
        setLanguage(e.target.value);
        localStorage.setItem('myai_lang', e.target.value);
    };

    const handleClearData = () => {
        if (window.confirm(t("settings_clear_confirm") || "Are you sure you want to delete ALL your chats, tasks, and settings? This cannot be undone.")) {
            localStorage.clear();
            window.location.reload();
        }
    };

    return (
        <div className="settings-container" style={{ padding: "2rem", height: "100%", overflowY: "auto", color: "var(--text-main)" }}>
            <div className="header-area" style={{ marginBottom: "2rem" }}>
                <h2 style={{ fontSize: "2rem", fontFamily: "'Outfit', sans-serif" }}>{t("settings_title")}</h2>
            </div>

            {/* THEMES */}
            <section className="settings-section" style={{ background: "var(--ai-msg-bg)", padding: "1.5rem", borderRadius: "16px", border: "1px solid var(--glass-border)" }}>
                <h3 style={{ fontSize: "1.2rem", marginBottom: "1rem" }}>{t("settings_appearance")}</h3>
                <p style={{ color: "var(--text-muted)", marginBottom: "1.5rem", fontSize: "0.95rem" }}>
                    {t("settings_appearance_sub")}
                </p>

                <div className="theme-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "1rem" }}>
                    {themes.map(t_item => (
                        <div
                            key={t_item.id}
                            className={`theme-card ${theme === t_item.id ? 'active' : ''}`}
                            onClick={() => setTheme(t_item.id)}
                            style={{
                                cursor: "pointer",
                                padding: "1rem",
                                borderRadius: "12px",
                                border: `2px solid ${theme === t_item.id ? 'var(--accent-color)' : 'var(--glass-border)'}`,
                                background: "rgba(0,0,0,0.2)",
                                transition: "all 0.3s ease",
                                textAlign: "center",
                                display: "flex",
                                flexDirection: "column",
                                alignItems: "center",
                                gap: "0.75rem"
                            }}
                        >
                            <div
                                style={{
                                    width: "48px",
                                    height: "48px",
                                    borderRadius: "50%",
                                    backgroundColor: t_item.color,
                                    border: t_item.border ? `1px solid ${t_item.border}` : "none",
                                    boxShadow: theme === t_item.id ? `0 0 15px var(--accent-color)` : "none"
                                }}
                            />
                            <span style={{ fontWeight: theme === t_item.id ? "600" : "500" }}>
                                {t(`settings_theme_${t_item.id}`) || t_item.name}
                            </span>
                        </div>
                    ))}
                </div>
            </section>

            {/* ALARM & REMINDER SOUND SELECTOR */}
            <section className="settings-section" style={{ background: "var(--ai-msg-bg)", padding: "1.5rem", borderRadius: "16px", border: "1px solid var(--glass-border)", marginTop: "1.5rem" }}>
                <h3 style={{ fontSize: "1.2rem", marginBottom: "0.5rem" }}>{t("settings_sound_title")}</h3>
                <p style={{ color: "var(--text-muted)", marginBottom: "1.5rem", fontSize: "0.95rem" }}>
                    {t("settings_sound_sub")}
                </p>

                <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                    {SOUND_PRESETS.map((preset) => {
                        const isCurrent = selectedSound === preset.id;
                        return (
                            <div
                                key={preset.id}
                                onClick={() => handleSelectSound(preset.id)}
                                style={{
                                    display: "flex",
                                    justifyContent: "space-between",
                                    alignItems: "center",
                                    padding: "0.9rem 1.25rem",
                                    borderRadius: "12px",
                                    background: isCurrent ? "rgba(99, 102, 241, 0.15)" : "rgba(0, 0, 0, 0.2)",
                                    border: `1.5px solid ${isCurrent ? "var(--accent-color)" : "var(--glass-border)"}`,
                                    cursor: "pointer",
                                    transition: "all 0.2s ease"
                                }}
                            >
                                <div style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
                                    <div style={{
                                        width: "20px",
                                        height: "20px",
                                        borderRadius: "50%",
                                        border: `2px solid ${isCurrent ? "var(--accent-color)" : "var(--text-muted)"}`,
                                        display: "flex",
                                        alignItems: "center",
                                        justifyContent: "center",
                                        background: isCurrent ? "var(--accent-color)" : "transparent"
                                    }}>
                                        {isCurrent && <div style={{ width: "8px", height: "8px", borderRadius: "50%", background: "#fff" }} />}
                                    </div>
                                    <div>
                                        <div style={{ fontWeight: isCurrent ? "600" : "500", fontSize: "0.95rem", color: "var(--text-main)" }}>
                                            {t(`settings_sound_${preset.id}`) || preset.name}
                                        </div>
                                        <div style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
                                            {t(`settings_sound_${preset.id}_desc`) || preset.desc}
                                        </div>
                                    </div>
                                </div>

                                <button
                                    onClick={(e) => handlePreviewSound(e, preset.id)}
                                    style={{
                                        background: "transparent",
                                        border: "1px solid var(--accent-color)",
                                        color: "var(--accent-color)",
                                        padding: "0.4rem 0.85rem",
                                        borderRadius: "8px",
                                        cursor: "pointer",
                                        fontSize: "0.85rem",
                                        fontWeight: "600",
                                        transition: "all 0.2s ease"
                                    }}
                                    onMouseOver={(e) => { e.currentTarget.style.background = "var(--accent-color)"; e.currentTarget.style.color = "#fff"; }}
                                    onMouseOut={(e) => { e.currentTarget.style.background = "transparent"; e.currentTarget.style.color = "var(--accent-color)"; }}
                                    title={`Preview ${t(`settings_sound_${preset.id}`) || preset.name}`}
                                >
                                    {t("settings_sound_preview")}
                                </button>
                            </div>
                        );
                    })}
                </div>
            </section>

            {/* LANGUAGE */}
            <section className="settings-section" style={{ background: "var(--ai-msg-bg)", padding: "1.5rem", borderRadius: "16px", border: "1px solid var(--glass-border)", marginTop: "1.5rem" }}>
                <h3 style={{ fontSize: "1.2rem", marginBottom: "1rem" }}>{t("settings_language")}</h3>
                <p style={{ color: "var(--text-muted)", marginBottom: "1rem", fontSize: "0.95rem" }}>
                    {t("settings_language_sub")}
                </p>
                <select
                    value={language}
                    onChange={handleLanguageChange}
                    style={{
                        padding: "0.75rem",
                        borderRadius: "8px",
                        background: "rgba(0,0,0,0.2)",
                        color: "var(--text-main)",
                        border: "1px solid var(--glass-border)",
                        fontFamily: "'Inter', sans-serif",
                        fontSize: "1rem",
                        outline: "none",
                        cursor: "pointer",
                        width: "100%",
                        maxWidth: "300px"
                    }}
                >
                    <option value="en">English (US)</option>
                    <option value="es">Español (ES)</option>
                    <option value="fr">Français (FR)</option>
                    <option value="de">Deutsch (DE)</option>
                    <option value="hi">हिन्दी (HI)</option>
                </select>
            </section>

            {/* DATA RESET */}
            <section className="settings-section" style={{ background: "var(--ai-msg-bg)", padding: "1.5rem", borderRadius: "16px", border: "1px solid var(--glass-border)", marginTop: "1.5rem" }}>
                <h3 style={{ fontSize: "1.2rem", marginBottom: "1rem" }}>{t("settings_data")}</h3>
                <p style={{ color: "var(--text-muted)", marginBottom: "1.5rem", fontSize: "0.95rem" }}>
                    {t("settings_data_sub")}
                </p>

                <button
                    onClick={handleClearData}
                    style={{
                        background: "rgba(239, 68, 68, 0.2)",
                        color: "#ef4444",
                        border: "1px solid #ef4444",
                        padding: "0.75rem 1.5rem",
                        borderRadius: "8px",
                        cursor: "pointer",
                        fontWeight: "600",
                        transition: "all 0.2s"
                    }}
                    onMouseOver={(e) => { e.currentTarget.style.background = "#ef4444"; e.currentTarget.style.color = "white"; }}
                    onMouseOut={(e) => { e.currentTarget.style.background = "rgba(239, 68, 68, 0.2)"; e.currentTarget.style.color = "#ef4444"; }}
                >
                    {t("settings_clear_data")}
                </button>
            </section>

            {/* ABOUT */}
            <section className="settings-section" style={{ background: "var(--ai-msg-bg)", padding: "1.5rem", borderRadius: "16px", border: "1px solid var(--glass-border)", marginTop: "1.5rem" }}>
                <h3 style={{ fontSize: "1.2rem", marginBottom: "1rem" }}>{t("settings_account")}</h3>
                <p style={{ color: "var(--text-muted)", marginBottom: "1.5rem", fontSize: "0.95rem" }}>
                    {t("settings_account_sub")}
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', fontSize: '0.95rem', color: "var(--text-main)" }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid var(--glass-border)', paddingBottom: '0.5rem' }}>
                        <span style={{ color: "var(--text-muted)" }}>{t("settings_version")}:</span>
                        <span>TaskPilot v1.2.0 (Stable)</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid var(--glass-border)', paddingBottom: '0.5rem' }}>
                        <span style={{ color: "var(--text-muted)" }}>{t("settings_license")}:</span>
                        <span>Free (Local Engine)</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: "var(--text-muted)" }}>{t("settings_backend_api")}:</span>
                        <span style={{ color: "#22c55e" }}>{t("settings_backend_connected")}</span>
                    </div>
                </div>
            </section>
        </div>
    );
}
