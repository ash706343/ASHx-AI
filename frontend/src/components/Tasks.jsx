import { useState, useRef, useEffect } from "react";
import { 
    alarmEngine, 
    sendWindowsNotification, 
    requestWindowsNotificationPermission 
} from "../utils/alarmManager";

// Web Speech API
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

export default function Tasks({ 
    tasks = [], 
    addTask: parentAddTask, 
    toggleTask: parentToggleTask, 
    deleteTask: parentDeleteTask, 
    editTask: parentEditTask, 
    triggerTestAlarm,
    language = "en",
    t 
}) {
    const [text, setText] = useState("");
    const [taskTime, setTaskTime] = useState("");

    // Custom Time Picker State
    const [showTimePicker, setShowTimePicker] = useState(false);
    const [timeFormat, setTimeFormat] = useState('12h');
    const [pickerHour, setPickerHour] = useState('12');
    const [pickerMinute, setPickerMinute] = useState('00');
    const [pickerAmPm, setPickerAmPm] = useState('AM');

    // Windows Notification Permission Status
    const [notifPermission, setNotifPermission] = useState(
        typeof window !== "undefined" && "Notification" in window ? Notification.permission : "unsupported"
    );

    useEffect(() => {
        if ("Notification" in window) {
            setNotifPermission(Notification.permission);
        }
    }, []);

    const handleEnableNotifications = async () => {
        const granted = await requestWindowsNotificationPermission();
        setNotifPermission(granted ? "granted" : "denied");
        if (granted) {
            sendWindowsNotification(
                "🔔 TaskPilot Windows Notifications Enabled",
                "Reminders and alarms will now appear on your Windows notification panel.",
                "enabled-welcome"
            );
        } else {
            alert("Notification permission was denied. Please allow notifications in your browser address bar.");
        }
    };

    const handleTestAlarmAndNotification = async () => {
        const granted = await requestWindowsNotificationPermission();
        setNotifPermission(granted ? "granted" : "denied");

        if (triggerTestAlarm) {
            triggerTestAlarm();
        } else {
            alarmEngine.startAlarm();
            sendWindowsNotification(
                "🔔 TaskPilot Alarm & Notification Test",
                "Continuous alarm active! Click notification or screen to turn off.",
                "test-notif"
            );
        }
    };

    const handleAddTask = (forceText = text) => {
        if (!forceText.trim()) return;
        if (parentAddTask) {
            parentAddTask(forceText, taskTime);
        }
        setText("");
        setTaskTime("");
    };

    // Edit and Delete Tasks
    const [editingIndex, setEditingIndex] = useState(null);
    const [editTaskText, setEditTaskText] = useState("");

    const startEditing = (index, currentText, e) => {
        e.stopPropagation();
        setEditingIndex(index);
        setEditTaskText(currentText);
    };

    const saveEdit = (index, e) => {
        if (e) e.stopPropagation();
        if (!editTaskText.trim()) return;
        if (parentEditTask) {
            parentEditTask(index, editTaskText);
        }
        setEditingIndex(null);
    };

    const handleDeleteTask = (index, e) => {
        e.stopPropagation();
        if (parentDeleteTask) {
            parentDeleteTask(index);
        }
    };

    const handleToggleTask = (index) => {
        if (editingIndex === index) return;
        if (parentToggleTask) {
            parentToggleTask(index);
        }
    };

    // System Commander Logic with Windows Search style live suggestions
    const [commandText, setCommandText] = useState("");
    const [isListening, setIsListening] = useState(false);
    const [commandStatus, setCommandStatus] = useState("");
    const [suggestions, setSuggestions] = useState([]);
    const [showSuggestions, setShowSuggestions] = useState(false);
    const [isLaunching, setIsLaunching] = useState(false);
    const recognitionRef = useRef(null);
    const searchTimeoutRef = useRef(null);
    const commanderContainerRef = useRef(null);

    // Fetch matching apps from Windows
    const fetchAppSuggestions = async (query) => {
        try {
            const res = await fetch(`http://127.0.0.1:8000/apps?q=${encodeURIComponent(query)}`);
            if (!res.ok) return;
            const data = await res.json();
            if (data && data.apps) {
                setSuggestions(data.apps);
                setShowSuggestions(data.apps.length > 0);
            }
        } catch (err) {
            console.error("Could not fetch app suggestions", err);
        }
    };

    const handleCommandInputChange = (val) => {
        setCommandText(val);
        if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
        if (val.trim()) {
            searchTimeoutRef.current = setTimeout(() => {
                fetchAppSuggestions(val.trim());
            }, 120);
        } else {
            setSuggestions([]);
            setShowSuggestions(false);
        }
    };

    // Close suggestions on outside click
    useEffect(() => {
        const handleClickOutside = (e) => {
            if (commanderContainerRef.current && !commanderContainerRef.current.contains(e.target)) {
                setShowSuggestions(false);
            }
        };
        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
    }, []);

    // Voice Command Speech Recognition (live interim streaming + language sync)
    const lastExecutionTimeRef = useRef(0);
    const isExecutingRef = useRef(false);
    const liveTranscriptRef = useRef("");
    const [selectedApps, setSelectedApps] = useState([]);

    const speechLangMap = {
        en: "en-US",
        es: "es-ES",
        fr: "fr-FR",
        de: "de-DE",
        hi: "hi-IN"
    };

    const QUICK_APPS = [
        "Google Chrome",
        "Visual Studio Code",
        "Excel",
        "PowerPoint",
        "Word",
        "Calculator",
        "Notepad",
        "Windows Terminal",
        "Windows Settings",
        "Firefox"
    ];

    const QUICK_ROUTINES = [
        { label: "Coding Stack", apps: "Visual Studio Code, Google Chrome, Windows Terminal" },
        { label: "Office Suite", apps: "Excel, PowerPoint, Word" },
        { label: "Daily Tools", apps: "Google Chrome, Calculator, Notepad" }
    ];

    const toggleQuickApp = (appName) => {
        setSelectedApps(prev =>
            prev.includes(appName) ? prev.filter(a => a !== appName) : [...prev, appName]
        );
    };

    const launchSelectedApps = () => {
        if (selectedApps.length === 0) return;
        executeCommand(selectedApps.join(", "));
        setSelectedApps([]);
    };

    useEffect(() => {
        if (SpeechRecognition) {
            const rec = new SpeechRecognition();
            rec.continuous = false;
            rec.interimResults = true;
            rec.maxAlternatives = 3;
            rec.lang = speechLangMap[language] || "en-US";

            rec.onresult = (event) => {
                let finalStr = "";
                let interimStr = "";
                for (let i = 0; i < event.results.length; i++) {
                    const res = event.results[i];
                    const text = res[0]?.transcript || "";
                    if (res.isFinal) finalStr += text;
                    else interimStr += text;
                }
                const combined = (finalStr + interimStr).replace(/[.!?]+$/, "").trim();
                liveTranscriptRef.current = combined;
                setCommandText(combined);
                setShowSuggestions(false);

                if (finalStr.trim()) {
                    try { rec.stop(); } catch (e) {}
                    setIsListening(false);
                    liveTranscriptRef.current = "";
                    executeCommand(finalStr.replace(/[.!?]+$/, "").trim());
                }
            };

            rec.onend = () => {
                setIsListening(false);
                if (liveTranscriptRef.current) {
                    const pending = liveTranscriptRef.current;
                    liveTranscriptRef.current = "";
                    executeCommand(pending);
                }
            };
            rec.onerror = (event) => {
                setIsListening(false);
                liveTranscriptRef.current = "";
                if (event.error === "not-allowed" || event.error === "service-not-allowed") {
                    setCommandStatus("Microphone permission denied. Allow mic access in your browser.");
                } else if (event.error === "no-speech") {
                    setCommandStatus("No speech detected. Please speak clearly and try again.");
                } else if (event.error === "audio-capture") {
                    setCommandStatus("No microphone detected on this computer.");
                } else {
                    setCommandStatus("Voice recognition error. Please try again.");
                }
            };

            recognitionRef.current = rec;
        }
        return () => {
            if (recognitionRef.current) {
                try { recognitionRef.current.abort(); } catch (e) {}
            }
        };
    }, [language]);

    const toggleListen = () => {
        if (!recognitionRef.current) {
            alert("Your browser does not support Speech Recognition.");
            return;
        }
        if (isListening) {
            recognitionRef.current.stop();
        } else {
            liveTranscriptRef.current = "";
            recognitionRef.current.lang = speechLangMap[language] || "en-US";
            setCommandStatus("Listening... speak an app or multiple apps (e.g. 'open chrome and excel').");
            try {
                recognitionRef.current.start();
                setIsListening(true);
            } catch (e) {
                setIsListening(false);
            }
        }
    };

    // Voice to Text for Tasks (live interim streaming + language sync)
    const [isTaskListening, setIsTaskListening] = useState(false);
    const taskRecognitionRef = useRef(null);
    const taskBaseTextRef = useRef("");
    const taskTextRef = useRef("");
    taskTextRef.current = text;

    useEffect(() => {
        if (SpeechRecognition) {
            const rec = new SpeechRecognition();
            rec.continuous = false;
            rec.interimResults = true;
            rec.maxAlternatives = 3;
            rec.lang = speechLangMap[language] || "en-US";

            rec.onresult = (event) => {
                let finalStr = "";
                let interimStr = "";
                for (let i = 0; i < event.results.length; i++) {
                    const res = event.results[i];
                    const txt = res[0]?.transcript || "";
                    if (res.isFinal) finalStr += txt;
                    else interimStr += txt;
                }
                const combined = (finalStr + interimStr).trim();
                const prefix = taskBaseTextRef.current.trim();
                setText(prefix ? `${prefix} ${combined}`.trim() : combined);
            };

            rec.onend = () => setIsTaskListening(false);
            rec.onerror = () => setIsTaskListening(false);
            taskRecognitionRef.current = rec;
        }
        return () => {
            if (taskRecognitionRef.current) {
                try { taskRecognitionRef.current.abort(); } catch (e) {}
            }
        };
    }, [language]);

    const toggleTaskListen = () => {
        if (!taskRecognitionRef.current) return;
        if (isTaskListening) {
            taskRecognitionRef.current.stop();
            setIsTaskListening(false);
        } else {
            taskBaseTextRef.current = taskTextRef.current;
            taskRecognitionRef.current.lang = speechLangMap[language] || "en-US";
            try {
                taskRecognitionRef.current.start();
                setIsTaskListening(true);
            } catch (e) {
                setIsTaskListening(false);
            }
        }
    };

    const executeCommand = async (textToRun) => {
        const cmd = typeof textToRun === 'string' ? textToRun : commandText;
        if (!cmd.trim()) return;

        const now = Date.now();
        // Responsive debounce (1.2 seconds) to prevent accidental double-clicks while remaining snappy
        if (now - lastExecutionTimeRef.current < 1200 || isExecutingRef.current) {
            console.log("Debouncing duplicate execution for:", cmd);
            return;
        }
        lastExecutionTimeRef.current = now;
        isExecutingRef.current = true;

        setIsLaunching(true);
        setShowSuggestions(false);
        setCommandStatus(`Searching Windows for "${cmd}"...`);

        try {
            const res = await fetch("http://127.0.0.1:8000/command", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ command: cmd })
            });
            const data = await res.json();
            setCommandStatus(data.message || "Command completed.");

            // IF NO APPLICATION FOUND: POP UP JAVASCRIPT ALERT (DO NOT OPEN WEBPAGE)
            if (data.status === "error") {
                alert(`❌ No Application Found\n\nThere is no such application "${cmd}" installed on this computer.`);
            }
            setCommandText("");
        } catch (err) {
            console.error("Failed executing OS command", err);
            setCommandStatus("Commander is offline. Start the backend on port 8000 and try again.");
            alert("⚠️ TaskPilot Backend is offline. Please start the backend on port 8000.");
        } finally {
            setIsLaunching(false);
            isExecutingRef.current = false;
        }
    };

    const handleSelectApp = (appName) => {
        setCommandText(appName);
        executeCommand(appName);
    };

    return (
        <div className="tasks-container">
            <div className="header-area" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
                <div>
                    <h2>{t("tasks_header")}</h2>
                    <span style={{ color: "var(--text-muted)", fontWeight: "500" }}>
                        {tasks.filter(tk => !tk.done).length} {t("tasks_pending")}
                    </span>
                </div>

                {/* NOTIFICATION STATUS & ALARM TEST BUTTONS */}
                <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                    {notifPermission !== "granted" ? (
                        <button 
                            className="alarm-test-pill warning"
                            onClick={handleEnableNotifications}
                            title="Click to allow Windows notifications"
                        >
                            {t("tasks_enable_notif")}
                        </button>
                    ) : (
                        <span className="notif-badge active" title="Windows Notifications are connected">
                            {t("tasks_notif_connected")}
                        </span>
                    )}

                    <button 
                        className="alarm-test-pill"
                        onClick={handleTestAlarmAndNotification}
                        title="Test alarm buzzer and Windows notification panel banner"
                    >
                        {t("tasks_test_alarm")}
                    </button>
                </div>
            </div>

            <div className="task-input">
                <button className={`mic-btn ${isTaskListening ? 'listening' : ''}`} onClick={toggleTaskListen} title="Voice dictate task">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"></path><path d="M19 10v2a7 7 0 0 1-14 0v-2"></path><line x1="12" y1="19" x2="12" y2="22"></line></svg>
                </button>
                <input
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder={t("tasks_speak_type")}
                    onKeyDown={(e) => e.key === "Enter" && handleAddTask()}
                />
                <button
                    className="fidget-btn"
                    onClick={() => setShowTimePicker(true)}
                    title="Set an alarm reminder"
                    style={{ background: 'transparent', color: 'var(--text-main)', border: 'none', borderBottom: '2px solid var(--glass-border)', outline: 'none', padding: '0.25rem 0.5rem', cursor: 'pointer', fontFamily: "'Outfit', sans-serif" }}
                >
                    {taskTime ? `⏰ ${taskTime}` : `⏰ ${t("tasks_set_time")}`}
                </button>
                <button className="btn-primary" onClick={() => handleAddTask()}>{t("tasks_add")}</button>
            </div>

            <div className="command-bar-container" ref={commanderContainerRef}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: "0.75rem" }}>
                    <h3 style={{ margin: 0, fontSize: "1.1rem", fontFamily: "'Outfit', sans-serif" }}>{t("tasks_commander_title")}</h3>
                    <span style={{ fontSize: "0.8rem", color: "var(--text-muted)", opacity: 0.85 }}>{t("tasks_commander_sub")}</span>
                </div>
                
                <div className="command-input" style={{ position: 'relative' }}>
                    <button className={`mic-btn ${isListening ? 'listening' : ''}`} onClick={toggleListen} title="Voice Command">
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"></path><path d="M19 10v2a7 7 0 0 1-14 0v-2"></path><line x1="12" y1="19" x2="12" y2="22"></line></svg>
                    </button>
                    <input 
                        value={commandText}
                        onChange={(e) => handleCommandInputChange(e.target.value)}
                        onFocus={() => {
                            if (commandText.trim()) fetchAppSuggestions(commandText.trim());
                        }}
                        placeholder={t("tasks_commander_placeholder")}
                        onKeyDown={(e) => {
                            if (e.key === "Enter") {
                                executeCommand(commandText);
                            }
                        }}
                    />
                    <button 
                        className="btn-primary" 
                        disabled={isLaunching || !commandText.trim()}
                        onClick={() => executeCommand(commandText)}
                        style={{ padding: '0.5rem 1rem', fontSize: '0.9rem', borderRadius: '10px' }}
                    >
                        {t("tasks_commander_launch")}
                    </button>
                </div>

                {/* Windows Search Style Live Suggestions Dropdown */}
                {showSuggestions && suggestions.length > 0 && (
                    <div className="os-search-dropdown">
                        <div className="os-search-header">
                            <span>{t("tasks_commander_best_match")}</span>
                            <span className="os-search-hint">{t("tasks_commander_press_enter")}</span>
                        </div>
                        {suggestions.map((app, idx) => (
                            <div 
                                key={idx} 
                                className="os-search-item"
                                onClick={() => handleSelectApp(app.name)}
                            >
                                <div className="os-app-icon">
                                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                        <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
                                        <line x1="3" y1="9" x2="21" y2="9"></line>
                                        <line x1="9" y1="21" x2="9" y2="9"></line>
                                    </svg>
                                </div>
                                <div className="os-app-info">
                                    <span className="os-app-name">{app.name}</span>
                                    <span className="os-app-type">{t("tasks_commander_installed_app")}</span>
                                </div>
                                <span className="os-app-action">{t("tasks_commander_open")}</span>
                            </div>
                        ))}
                    </div>
                )}

                {commandStatus && (
                    <p role="status" style={{ margin: "0.65rem 0 0", color: "var(--accent-color)", fontSize: "0.9rem", fontWeight: "500" }}>
                        {commandStatus}
                    </p>
                )}

                {/* Multi-App Quick Launch & Routines */}
                <div className="multi-launch-panel">
                    <div className="multi-launch-row">
                        <span className="multi-launch-label">Routines:</span>
                        {QUICK_ROUTINES.map((routine) => (
                            <button
                                key={routine.label}
                                type="button"
                                className="routine-chip-btn"
                                disabled={isLaunching}
                                onClick={() => executeCommand(routine.apps)}
                                title={`Launch: ${routine.apps}`}
                            >
                                {routine.label}
                            </button>
                        ))}
                    </div>
                    <div className="multi-launch-row">
                        <span className="multi-launch-label">Multi-Select:</span>
                        {QUICK_APPS.map((appName) => {
                            const active = selectedApps.includes(appName);
                            return (
                                <button
                                    key={appName}
                                    type="button"
                                    className={`app-select-chip ${active ? "selected" : ""}`}
                                    onClick={() => toggleQuickApp(appName)}
                                >
                                    {active ? "✓ " : ""}{appName}
                                </button>
                            );
                        })}
                        {selectedApps.length > 0 && (
                            <button
                                type="button"
                                className="btn-primary"
                                disabled={isLaunching}
                                onClick={launchSelectedApps}
                                style={{ padding: "0.35rem 0.9rem", fontSize: "0.8rem" }}
                            >
                                Launch Selected ({selectedApps.length})
                            </button>
                        )}
                    </div>
                </div>
            </div>

            <div className="tasks-list">
                {tasks.map((taskItem, i) => (
                    <div key={taskItem.id || i} className={`task-item ${taskItem.done ? "completed" : ""}`} onClick={() => handleToggleTask(i)}>
                        <div className="check">
                            {taskItem.done && <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>}
                        </div>

                        {editingIndex === i ? (
                            <input
                                value={editTaskText}
                                onChange={(e) => setEditTaskText(e.target.value)}
                                onClick={(e) => e.stopPropagation()}
                                onKeyDown={(e) => {
                                    if (e.key === "Enter") saveEdit(i, e);
                                    if (e.key === "Escape") setEditingIndex(null);
                                }}
                                autoFocus
                                style={{ flex: 1, background: 'var(--ai-msg-bg)', border: '1px solid var(--accent-color)', borderRadius: '4px', color: 'var(--text-main)', padding: '0.25rem 0.5rem', outline: 'none' }}
                            />
                        ) : (
                            <span style={{ flex: 1 }}>{taskItem.text}</span>
                        )}

                        {taskItem.time && editingIndex !== i && (
                            <span style={{ fontSize: "0.85rem", color: "var(--accent-color)", marginRight: '1rem', fontWeight: "600" }}>
                                ⏰ {taskItem.time}
                            </span>
                        )}

                        <div className="task-actions" style={{ display: 'flex', gap: '0.5rem', marginLeft: 'auto' }}>
                            {editingIndex === i ? (
                                <button className="icon-action-btn" onClick={(e) => saveEdit(i, e)} title={t("tasks_edit_save")} style={{ color: '#22c55e' }}>
                                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
                                </button>
                            ) : (
                                <button className="icon-action-btn" onClick={(e) => startEditing(i, taskItem.text, e)} title={t("tasks_edit_task")} style={{ color: 'var(--text-muted)' }}>
                                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>
                                </button>
                            )}
                            <button className="icon-action-btn" onClick={(e) => handleDeleteTask(i, e)} title={t("tasks_delete_task")} style={{ color: '#ef4444' }}>
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                            </button>
                        </div>
                    </div>
                ))}
            </div>

            {/* CUSTOM TIME PICKER MODAL */}
            {showTimePicker && (
                <div className="time-picker-overlay">
                    <div className="time-picker-modal">
                        <h3>{t("tasks_time_picker_title")}</h3>

                        <div className="time-format-toggle">
                            <button className={timeFormat === '12h' ? 'active' : ''} onClick={() => setTimeFormat('12h')}>{t("tasks_time_12h")}</button>
                            <button className={timeFormat === '24h' ? 'active' : ''} onClick={() => setTimeFormat('24h')}>{t("tasks_time_24h")}</button>
                        </div>

                        <div className="time-selectors">
                            <select value={pickerHour} onChange={e => setPickerHour(e.target.value)}>
                                {Array.from({ length: timeFormat === '12h' ? 12 : 24 }, (_, i) => {
                                    const val = timeFormat === '12h' ? (i + 1) : i;
                                    const strVal = val.toString().padStart(2, '0');
                                    return <option key={strVal} value={strVal}>{strVal}</option>;
                                })}
                            </select>
                            <span style={{ color: 'var(--text-main)', fontWeight: 'bold' }}>:</span>
                            <select value={pickerMinute} onChange={e => setPickerMinute(e.target.value)}>
                                {Array.from({ length: 60 }, (_, i) => {
                                    const val = i.toString().padStart(2, '0');
                                    return <option key={val} value={val}>{val}</option>;
                                })}
                            </select>

                            {timeFormat === '12h' && (
                                <select value={pickerAmPm} onChange={e => setPickerAmPm(e.target.value)}>
                                    <option value="AM">AM</option>
                                    <option value="PM">PM</option>
                                </select>
                            )}
                        </div>

                        <div className="time-picker-actions">
                            <button onClick={() => setShowTimePicker(false)} style={{ background: 'transparent', color: 'var(--text-main)', border: 'none', cursor: 'pointer', padding: '0.5rem 1rem' }}>{t("tasks_time_cancel")}</button>
                            <button className="btn-primary" onClick={() => {
                                let finalH = parseInt(pickerHour, 10);
                                if (timeFormat === '12h') {
                                    if (pickerAmPm === 'PM' && finalH !== 12) finalH += 12;
                                    if (pickerAmPm === 'AM' && finalH === 12) finalH = 0;
                                }
                                const finalTimeStr = `${finalH.toString().padStart(2, '0')}:${pickerMinute}`;
                                setTaskTime(finalTimeStr);
                                setShowTimePicker(false);
                            }}>{t("tasks_time_done")}</button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
