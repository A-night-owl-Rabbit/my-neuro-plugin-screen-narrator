// plugins/built-in/screen-narrator/index.js
// 用户每次发话前自动截桌面截图，由独立视觉模型转述为文字，
// 通过 system prompt 注入主对话上下文，实现"图片转述"。
const { Plugin } = require('../../../js/core/plugin-base.js');
const { ipcRenderer } = require('electron');

const PATCH_ID = 'screen-narrator';
const TAG = '[屏幕转述]';

function normalizeChatCompletionsEndpoint(url) {
    const value = String(url || '').trim();
    if (!value) return '';
    if (/\/chat\/completions\/?$/i.test(value)) {
        return value.replace(/\/+$/, '');
    }
    return `${value.replace(/\/+$/, '')}/chat/completions`;
}

class ScreenNarratorPlugin extends Plugin {
    static _toBool(val, defaultVal = true) {
        if (typeof val === 'boolean') return val;
        if (typeof val === 'string') {
            const s = val.trim().toLowerCase();
            if (s === '' ) return defaultVal;
            if (['false', '0', 'no', 'off'].includes(s)) return false;
            if (['true', '1', 'yes', 'on'].includes(s)) return true;
        }
        if (typeof val === 'number') return val !== 0;
        return defaultVal;
    }

    constructor(metadata, context) {
        super(metadata, context);
        this._enabled = false;
        this._triggerSources = [];
        this._imageDetail = 'high';
        this._timeoutMs = 90000;
        this._minIntervalMs = 0;
        this._maxNarrationChars = 0;
        this._responseMaxTokens = 800;
        this._apiUrl = '';
        this._apiKey = '';
        this._model = '';
        this._narrationPrompt = '';
        this._injectionPrefix = '';

        this._lastShotTs = 0;
        this._lastNarration = '';
    }

    async onInit() {
        this._readConfig();
    }

    async onStart() {
        if (!this._enabled) {
            this.context.log('info', `${TAG} 已禁用，将不会拦截用户消息`);
            return;
        }
        if (!this._apiUrl || !this._model) {
            this.context.log(
                'warn',
                `${TAG} 视觉模型未完整配置，插件不会工作。请为 vision_model 选择提供商，或保留旧 api_url / api_key / model 配置`
            );
            return;
        }
        const sourceLabel = this._triggerSources.length > 0 ? this._triggerSources.join(',') : '全部';
        this.context.log(
            'info',
            `${TAG} 已启动 | 模型: ${this._model} | 触发来源: ${sourceLabel} | 超时: ${this._timeoutMs}ms`
            + (this._minIntervalMs > 0 ? ` | 最小间隔: ${this._minIntervalMs}ms` : '')
        );
    }

    async onStop() {
        try {
            this.context.removeSystemPromptPatch(PATCH_ID);
        } catch (e) {
            // ignore
        }
    }

    /**
     * 用户每次发话前触发：截图 → 视觉模型转述 → 注入 system prompt。
     * 任何异常都被吞掉、不会阻塞用户消息发送。
     */
    async onUserInput(event) {
        if (!this._enabled) return;
        if (!this._apiUrl || !this._model) return;

        const source = event && event.source ? String(event.source) : '';
        if (this._triggerSources.length > 0 && source && !this._triggerSources.includes(source)) {
            return;
        }

        try {
            const now = Date.now();
            const canReuse = this._minIntervalMs > 0
                && this._lastNarration
                && (now - this._lastShotTs) < this._minIntervalMs;

            let narration;
            if (canReuse) {
                narration = this._lastNarration;
                this.context.log('info', `${TAG} 复用上次转述（${now - this._lastShotTs}ms 内）`);
            } else {
                const base64 = await this._takeScreenshot();
                if (!base64) {
                    try { this.context.removeSystemPromptPatch(PATCH_ID); } catch (_) {}
                    return;
                }
                narration = await this._narrate(base64);
                if (!narration) {
                    try { this.context.removeSystemPromptPatch(PATCH_ID); } catch (_) {}
                    return;
                }
                this._lastShotTs = now;
                this._lastNarration = narration;
            }

            const injected = this._injectionPrefix
                ? `${this._injectionPrefix}\n${narration}`
                : narration;
            this.context.addSystemPromptPatch(PATCH_ID, injected);
            this.context.log('info', `${TAG} 已注入屏幕转述（${narration.length} 字）`);
        } catch (e) {
            this.context.log('warn', `${TAG} 处理失败: ${e.message}`);
            try { this.context.removeSystemPromptPatch(PATCH_ID); } catch (_) {}
        }
    }

    _readConfig() {
        const cfg = (this.context.getPluginFileConfig && this.context.getPluginFileConfig()) || {};

        this._enabled = ScreenNarratorPlugin._toBool(cfg.enabled, true);

        const rawSources = String(cfg.trigger_sources ?? 'voice,text').trim();
        this._triggerSources = rawSources
            ? rawSources.split(',').map(s => s.trim()).filter(Boolean)
            : [];

        const detail = String(cfg.image_detail || 'low').trim().toLowerCase();
        this._imageDetail = ['low', 'high', 'auto'].includes(detail) ? detail : 'low';

        const rawTimeout = parseInt(cfg.request_timeout_ms, 10);
        this._timeoutMs = Number.isFinite(rawTimeout) && rawTimeout > 0 ? rawTimeout : 90000;

        const rawMin = parseInt(cfg.min_interval_ms, 10);
        this._minIntervalMs = Number.isFinite(rawMin) && rawMin > 0 ? rawMin : 0;

        const rawMax = parseInt(cfg.max_narration_chars, 10);
        this._maxNarrationChars = Number.isFinite(rawMax) && rawMax > 0 ? rawMax : 0;

        const rawResponseMax = parseInt(cfg.response_max_tokens, 10);
        this._responseMaxTokens = Number.isFinite(rawResponseMax) && rawResponseMax > 0 ? rawResponseMax : 800;

        const vm = this._resolveVisionModel(cfg.vision_model || {});
        this._apiUrl = String(vm.api_url || '').trim();
        this._apiKey = String(vm.api_key || '').trim();
        this._model  = String(vm.model || '').trim();

        this._narrationPrompt = String(cfg.narration_prompt || '').trim();
        this._injectionPrefix = String(cfg.injection_prefix || '').trim();
    }

    _resolveVisionModel(modelConfig) {
        const original = { ...(modelConfig || {}) };
        const providerId = String(original.provider_id || '').trim();
        const providerModelId = providerId ? String(original.model_id || '').trim() : '';
        let resolved = null;

        if (providerId) {
            resolved = this.context.resolveLLM(providerId, providerModelId || null);
        } else if (original.api_url && original.api_key && original.model) {
            resolved = original;
        } else {
            resolved = this.context.resolveLLM(null, null);
            if (!resolved?.api_url && global.voiceChat?.API_URL) {
                resolved = {
                    api_url: global.voiceChat.API_URL,
                    api_key: global.voiceChat.API_KEY || '',
                    model: global.voiceChat.MODEL || ''
                };
            }
        }

        if (!resolved?.api_url || !resolved?.model) {
            return original;
        }
        return {
            ...original,
            api_url: normalizeChatCompletionsEndpoint(resolved.api_url),
            api_key: resolved.api_key || '',
            model: resolved.model
        };
    }

    async _takeScreenshot() {
        try {
            const base64 = await ipcRenderer.invoke('take-screenshot');
            if (!base64) {
                this.context.log('warn', `${TAG} 截图返回为空`);
                return '';
            }
            return base64;
        } catch (e) {
            this.context.log('warn', `${TAG} 截图失败: ${e.message}`);
            return '';
        }
    }

    async _narrate(base64) {
        if (!base64) return '';

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this._timeoutMs);

        try {
            const response = await fetch(this._apiUrl, {
                method: 'POST',
                signal: controller.signal,
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${this._apiKey}`
                },
                body: JSON.stringify({
                    model: this._model,
                    messages: [{
                        role: 'user',
                        content: [
                            { type: 'text', text: this._narrationPrompt },
                            {
                                type: 'image_url',
                                image_url: {
                                    url: `data:image/jpeg;base64,${base64}`,
                                    detail: this._imageDetail
                                }
                            }
                        ]
                    }],
                    max_tokens: this._responseMaxTokens,
                    temperature: 0.1
                })
            });

            if (!response.ok) {
                this.context.log('warn', `${TAG} 视觉模型 API 返回 ${response.status}`);
                return '';
            }

            const data = await response.json();
            let text = String(data?.choices?.[0]?.message?.content || '').trim();
            if (!text) {
                this.context.log('warn', `${TAG} 视觉模型未返回内容`);
                return '';
            }

            text = text.replace(/^["'`\s]+|["'`\s]+$/g, '').trim();

            if (this._maxNarrationChars > 0 && text.length > this._maxNarrationChars) {
                text = text.slice(0, this._maxNarrationChars) + '…';
            }

            return text;
        } catch (e) {
            if (e && e.name === 'AbortError') {
                this.context.log('warn', `${TAG} 视觉模型请求超时（${this._timeoutMs}ms）`);
            } else {
                this.context.log('warn', `${TAG} 视觉模型调用失败: ${e?.message || e}`);
            }
            return '';
        } finally {
            clearTimeout(timer);
        }
    }
}

module.exports = ScreenNarratorPlugin;
