import { AppConfigurationClient } from '@azure/app-configuration';

export interface PortalRuntimeConfig {
  maxUploadSizeMB: number;
  supportedLanguages: string[];
  enableAiSummary: boolean;
}

const DEFAULT_CONFIG: PortalRuntimeConfig = {
  maxUploadSizeMB: 50,
  supportedLanguages: ['en', 'lt', 'de', 'pl'],
  enableAiSummary: true,
};

let cachedConfig: PortalRuntimeConfig | null = null;
let cacheExpiresAt = 0;

export async function getPortalConfig(): Promise<PortalRuntimeConfig> {
  if (cachedConfig && Date.now() < cacheExpiresAt) {
    return cachedConfig;
  }

  const connStr = process.env.APPCONFIG_CONNECTION_STRING;
  if (!connStr) {
    return DEFAULT_CONFIG;
  }

  try {
    const client = new AppConfigurationClient(connStr);

    const [maxSizeSetting, langsSetting, summaryFlag] =
      await Promise.allSettled([
        client.getConfigurationSetting({ key: 'SpeechPortal:MaxUploadSizeMB' }),
        client.getConfigurationSetting({
          key: 'SpeechPortal:SupportedLanguages',
        }),
        client.getConfigurationSetting({
          key: '.appconfig.featureflag/EnableAiSummary',
        }),
      ]);

    const maxUploadSizeMB =
      maxSizeSetting.status === 'fulfilled' && maxSizeSetting.value.value
        ? Number(maxSizeSetting.value.value) || DEFAULT_CONFIG.maxUploadSizeMB
        : DEFAULT_CONFIG.maxUploadSizeMB;

    const supportedLanguages =
      langsSetting.status === 'fulfilled' && langsSetting.value.value
        ? langsSetting.value.value
            .split(',')
            .map((l) => l.trim().toLowerCase())
            .filter(Boolean)
        : DEFAULT_CONFIG.supportedLanguages;

    let enableAiSummary = DEFAULT_CONFIG.enableAiSummary;
    if (summaryFlag.status === 'fulfilled' && summaryFlag.value.value) {
      const parsed = JSON.parse(summaryFlag.value.value);
      if (typeof parsed.enabled === 'boolean') {
        enableAiSummary = parsed.enabled;
      }
    }

    cachedConfig = {
      maxUploadSizeMB,
      supportedLanguages,
      enableAiSummary,
    };
    cacheExpiresAt = Date.now() + 60_000;
    return cachedConfig;
  } catch {
    return DEFAULT_CONFIG;
  }
}
