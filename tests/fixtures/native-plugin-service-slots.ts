import type { CatalogPluginServiceSlot } from '../../src/domain/suite-service-slots.js'

export const label = { en: 'Gateway fixture', 'zh-CN': '网关夹具' }
const backend = (id: string, protocol: CatalogPluginServiceSlot['backends'][number]['protocol'], mode: string) =>
  ({
    id,
    label,
    protocol,
    mode,
    upstream: { endpoint: 'endpoint', key: 'key', model: 'model' },
    fields: [
      { name: 'endpoint', type: 'url', required: true },
      { name: 'key', type: 'secret', required: true },
      { name: 'model', type: 'text', required: true },
    ],
  }) as const
export const slots: CatalogPluginServiceSlot[] = [
  {
    id: 'chat',
    label,
    binding: {
      kind: 'revisioned-rpc',
      service: 'qiaomuCoverDesign',
      active: ['settings', 'ai'],
      selection: ['settings', 'ai', 'chatId'],
      profiles: ['settings', 'ai', 'chats'],
      idKey: 'id',
      snapshotKey: 'snap',
      maxProfiles: 100,
      fields: { endpoint: 'baseUrl', key: 'apiKey', model: 'model', mode: 'protocol' },
      empty: { preset: 'openai', protocol: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1-mini', apiKey: '' },
    },
    backends: [{ ...backend('openai', 'openai-chat', 'openai'), profile: { preset: 'custom' } }],
  },
  {
    id: 'image',
    label,
    binding: {
      kind: 'revisioned-rpc',
      service: 'qiaomuCoverDesign',
      active: ['settings', 'ai'],
      selection: ['settings', 'ai', 'imageId'],
      profiles: ['settings', 'ai', 'images'],
      idKey: 'id',
      snapshotKey: 'snap',
      maxProfiles: 100,
      fields: { endpoint: 'imageBaseUrl', key: 'imageKey', model: 'imageModel', mode: 'imageEngine', enabled: 'imageOn' },
      empty: { imageEngine: 'api', imageBaseUrl: '', imageKey: '', imageModel: 'gpt-image-1', imageOn: false },
    },
    backends: [backend('openai', 'openai-image', 'api'), backend('seedream', 'seedream-image', 'ark')],
  },
]
