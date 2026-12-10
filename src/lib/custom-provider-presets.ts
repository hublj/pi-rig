import type { CustomProviderApi } from '@/types/api'

/**
 * Vendor presets for the add-provider form. Ids become the provider id in the
 * harness's models file, so they are stable, lowercase slugs. A preset only
 * fills the endpoints; the user still supplies the key and the models.
 */
export interface CustomProviderPreset {
  /** Provider id written to the models file. */
  id: string
  /** Brand name; vendor names are not translated. */
  label: string
  api: CustomProviderApi
  baseUrl: string
  /** A key value some local servers expect (Ollama accepts anything). */
  defaultApiKey?: string
  /** Short hint about where to get a key, shown under the field. */
  note?: string
}

export interface CustomProviderPresetGroup {
  id: 'cn' | 'global' | 'local'
  labelKey: 'settings.providers.custom.group.cn' | 'settings.providers.custom.group.global' | 'settings.providers.custom.group.local'
  presets: readonly CustomProviderPreset[]
}

export const CUSTOM_PROVIDER_PRESETS: readonly CustomProviderPresetGroup[] = [
  {
    id: 'cn',
    labelKey: 'settings.providers.custom.group.cn',
    presets: [
      { id: 'siliconflow', label: '硅基流动 SiliconFlow', api: 'openai-completions', baseUrl: 'https://api.siliconflow.cn/v1' },
      { id: 'volcengine', label: '火山方舟火山引擎', api: 'openai-completions', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3' },
      { id: 'dashscope', label: '阿里云百炼', api: 'openai-completions', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
      { id: 'deepseek', label: '深度求索 DeepSeek', api: 'openai-completions', baseUrl: 'https://api.deepseek.com/v1' },
      { id: 'moonshot', label: '月之暗面 Kimi', api: 'openai-completions', baseUrl: 'https://api.moonshot.cn/v1' },
      { id: 'zhipu', label: '智谱 GLM', api: 'openai-completions', baseUrl: 'https://open.bigmodel.cn/api/paas/v4' },
      { id: 'minimax', label: 'MiniMax', api: 'openai-completions', baseUrl: 'https://api.minimax.chat/v1' },
      { id: 'stepfun', label: '阶跃星辰 StepFun', api: 'openai-completions', baseUrl: 'https://api.stepfun.com/v1' },
      { id: 'hunyuan', label: '腾讯混元', api: 'openai-completions', baseUrl: 'https://api.hunyuan.cloud.tencent.com/v1' },
      { id: 'sensenova', label: '商汤日日新 SenseNova', api: 'openai-completions', baseUrl: 'https://token.sensenova.cn/v1' },
      { id: 'qianfan', label: '百度千帆', api: 'openai-completions', baseUrl: 'https://qianfan.baidubce.com/v2' },
      { id: 'modelscope', label: '魔搭 ModelScope', api: 'openai-completions', baseUrl: 'https://api-inference.modelscope.cn/v1' },
    ],
  },
  {
    id: 'global',
    labelKey: 'settings.providers.custom.group.global',
    presets: [
      { id: 'openrouter', label: 'OpenRouter', api: 'openai-completions', baseUrl: 'https://openrouter.ai/api/v1' },
      { id: 'openai', label: 'OpenAI', api: 'openai-completions', baseUrl: 'https://api.openai.com/v1' },
      { id: 'anthropic', label: 'Anthropic Claude', api: 'anthropic-messages', baseUrl: 'https://api.anthropic.com/v1' },
      { id: 'gemini', label: 'Google Gemini', api: 'google-generative-ai', baseUrl: 'https://generativelanguage.googleapis.com/v1beta' },
      { id: 'groq', label: 'Groq', api: 'openai-completions', baseUrl: 'https://api.groq.com/openai/v1' },
      { id: 'mistral', label: 'Mistral', api: 'openai-completions', baseUrl: 'https://api.mistral.ai/v1' },
      { id: 'xai', label: 'xAI Grok', api: 'openai-completions', baseUrl: 'https://api.x.ai/v1' },
      { id: 'together', label: 'Together AI', api: 'openai-completions', baseUrl: 'https://api.together.xyz/v1' },
      { id: 'fireworks', label: 'Fireworks', api: 'openai-completions', baseUrl: 'https://api.fireworks.ai/inference/v1' },
    ],
  },
  {
    id: 'local',
    labelKey: 'settings.providers.custom.group.local',
    presets: [
      { id: 'ollama', label: 'Ollama', api: 'openai-completions', baseUrl: 'http://localhost:11434/v1', defaultApiKey: 'ollama' },
      { id: 'lmstudio', label: 'LM Studio', api: 'openai-completions', baseUrl: 'http://localhost:1234/v1', defaultApiKey: 'lm-studio' },
      { id: 'vllm', label: 'vLLM / SGLang', api: 'openai-completions', baseUrl: 'http://localhost:8000/v1', defaultApiKey: 'local' },
    ],
  },
]

export const DEFAULT_PRESET: CustomProviderPreset = {
  id: '',
  label: '自定义 / OpenAI 兼容',
  api: 'openai-completions',
  baseUrl: '',
}
