/**
 * Antigravity Resets (reset-antigravity.com)
 * Complete Bilingual (English / 简体中文) Dictionary & Localization Helpers
 */

export type Locale = 'en' | 'zh';

export interface Translations {
  // Common / Meta
  siteTitle: string;
  siteSubtitle: string;
  domainName: string;
  unofficialDisclaimerShort: string;
  loading: string;
  refresh: string;
  copySuccess: string;
  copyFailed: string;
  share: string;
  saveImage: string;
  close: string;
  confirm: string;
  cancel: string;

  // Header / Navigation
  nav: {
    telemetry: string;
    countdown: string;
    woodenFish: string;
    subscribe: string;
    history: string;
    heatmap: string;
    legal: string;
    languageSwitch: string;
  };

  // Hero Section
  hero: {
    statusBadgeLive: string;
    statusBadgeInvestigating: string;
    statusBadgeOffline: string;
    lastResetTimeTitle: string;
    lastResetTimeAgo: string; // parameterized
    evidenceChainTitle: string;
    evidenceChainDesc: string;
    evidenceLink: string;
    evidenceSourceGithub: string;
    evidenceSourceCommunity: string;
    evidenceSourceProbe: string;
    verifiedAt: string;
  };

  // Countdown & Reference Window
  countdown: {
    title: string;
    subtitle: string;
    days: string;
    hours: string;
    minutes: string;
    seconds: string;
    timeRemaining: string;
    statusLikelyActive: string;
    statusPendingWindow: string;
    statusResetImminent: string;
    disclaimerBanner: string; // 明确标注为历史参考而非官方承诺
    estimatedWindow: string;
    windowConfidence: string;
  };

  // Wooden Fish (求重置木鱼)
  woodenFish: {
    title: string;
    subtitle: string;
    strikeButton: string;
    counterTotal: string;
    counterPastHour: string;
    strikesToday: string;
    floatingPraise: string[]; // 随机爽感文案
    rateLimitNotice: string;
    syncingStatus: string;
  };

  // Notification & Email Subscription
  subscription: {
    title: string;
    subtitle: string;
    inputPlaceholder: string;
    submitButton: string;
    submitting: string;
    doubleOptInNotice: string;
    successMessage: string;
    errorInvalidEmail: string;
    errorServer: string;
    errorAlreadySubscribed: string;
    privacyAssurance: string;
    webhookNotice: string;
  };

  // History & Telemetry Logs
  history: {
    title: string;
    subtitle: string;
    tableHeaders: {
      timeUTC: string;
      timeLocal: string;
      interval: string;
      confidence: string;
      evidenceSummary: string;
      proofLink: string;
    };
    filterAll: string;
    filterConfirmed: string;
    filterCommunity: string;
    exportCardButton: string;
    noDataTitle: string;
    noDataDesc: string;
  };

  // Heatmap
  heatmap: {
    title: string;
    subtitle: string;
    tooltipHover: string; // parameterized
    legendLow: string;
    legendHigh: string;
    hourAxisLabel: string;
    dayAxisLabel: string;
  };

  // Fallbacks & Error Boundaries
  errors: {
    networkErrorTitle: string;
    networkErrorDesc: string;
    retryButton: string;
    notFoundTitle: string;
    notFoundDesc: string;
    backHomeButton: string;
  };

  // Legal & Compliance
  legal: {
    disclaimerTab: string;
    privacyTab: string;
    dataAttributionTab: string;
    openSourceLicenseNotice: string;
    allRightsReserved: string;
  };
}

export const translations: Record<Locale, Translations> = {
  en: {
    siteTitle: 'Antigravity Resets',
    siteSubtitle: 'Real-Time Quota Telemetry & Empirical Reset Observatory',
    domainName: 'reset-antigravity.com',
    unofficialDisclaimerShort: 'Unofficial Community Project. Not affiliated with Google or Alphabet.',
    loading: 'Loading telemetry stream...',
    refresh: 'Refresh Status',
    copySuccess: 'Link copied to clipboard!',
    copyFailed: 'Failed to copy link.',
    share: 'Share Radar',
    saveImage: 'Save Snapshot',
    close: 'Close',
    confirm: 'Confirm',
    cancel: 'Cancel',

    nav: {
      telemetry: 'Telemetry',
      countdown: 'Estimated Window',
      woodenFish: 'Quota Fish',
      subscribe: 'Alerts',
      history: 'Evidence Log',
      heatmap: 'Cycle Heatmap',
      legal: 'Legal & Compliance',
      languageSwitch: 'Language / 语言',
    },

    hero: {
      statusBadgeLive: 'TELEMETRY STREAM LIVE',
      statusBadgeInvestigating: 'VERIFYING RESET PROOFS',
      statusBadgeOffline: 'PROBE STREAM STANDBY',
      lastResetTimeTitle: 'Most Recent Confirmed Reset',
      lastResetTimeAgo: 'Recorded {timeAgo}',
      evidenceChainTitle: 'Empirical Evidence Chain',
      evidenceChainDesc: 'Multi-node verification triangulated across GitHub commits, issues, probe feeds, and telemetry logs.',
      evidenceLink: 'Inspect Evidence',
      evidenceSourceGithub: 'GitHub Commits & Pull Requests',
      evidenceSourceCommunity: 'Community Telemetry Reports',
      evidenceSourceProbe: 'Automated Node Probes',
      verifiedAt: 'Verified At: {timestamp}',
    },

    countdown: {
      title: 'Next Quota Reset Window',
      subtitle: 'Algorithmic window based on rolling empirical historical intervals.',
      days: 'd',
      hours: 'h',
      minutes: 'm',
      seconds: 's',
      timeRemaining: 'Remaining to Target Window',
      statusLikelyActive: 'Quota Active (Normal Burn)',
      statusPendingWindow: 'Approaching Anticipated Window',
      statusResetImminent: 'Reset Imminent / Expected Anytime',
      disclaimerBanner: 'Note: Estimated window is derived from rolling statistical telemetry for community reference only; it is NOT an official guarantee, SLA, or direct promise from Google.',
      estimatedWindow: 'Projected Window Range',
      windowConfidence: 'Model Confidence: {percentage}%',
    },

    woodenFish: {
      title: 'Cyber Wooden Fish',
      subtitle: 'Tap the cyber fish to accrue collective karma for an accelerated quota reset.',
      strikeButton: 'Strike Wooden Fish (Tap Quota)',
      counterTotal: 'Global Strikes',
      counterPastHour: 'Strikes in Past Hour',
      strikesToday: 'Your Today Strikes',
      floatingPraise: [
        'Quota +1 ⚡',
        'Karma +1 🙏',
        'Cooldown Reduced 🕒',
        'Rate-Limit Vanished 🚀',
        'Token Cascade 🌊',
        'Speedy Reset ✨',
        'Anti-Gravity Maxed 🌌',
        'Bug Fixed 🐛',
        'Server Cooled Down ❄️'
      ],
      rateLimitNotice: 'Easy there! Cosmic karma is cooling down. Please tap again shortly.',
      syncingStatus: 'Syncing strike to global mesh...',
    },

    subscription: {
      title: 'Instant Reset Notification',
      subtitle: 'Receive real-time push alerts the exact moment a verified quota reset is confirmed.',
      inputPlaceholder: 'developer@example.com',
      submitButton: 'Subscribe to Alerts',
      submitting: 'Registering...',
      doubleOptInNotice: 'We enforce double opt-in. A confirmation link will be sent to your inbox.',
      successMessage: 'Confirmation email dispatched! Please verify your inbox to activate alerts.',
      errorInvalidEmail: 'Please enter a valid email address.',
      errorServer: 'Telemetry notification service unavailable. Please retry momentarily.',
      errorAlreadySubscribed: 'This email is already subscribed to alert broadcasts.',
      privacyAssurance: 'Strict Zero-Spam Guarantee: Used strictly for reset pings. Unsubscribe in 1-click anytime.',
      webhookNotice: 'Need Webhook / Discord / Telegram integration? API endpoints available in docs.',
    },

    history: {
      title: 'Historical Reset Evidence Log',
      subtitle: 'Complete chronological archive of past verified reset cycles and proof records.',
      tableHeaders: {
        timeUTC: 'Timestamp (UTC)',
        timeLocal: 'Local Time',
        interval: 'Observed Interval',
        confidence: 'Evidence Confidence',
        evidenceSummary: 'Signal Proof',
        proofLink: 'Source Proof',
      },
      filterAll: 'All Records',
      filterConfirmed: 'Triangulated (100%)',
      filterCommunity: 'Community Reports',
      exportCardButton: 'Export Evidence Card',
      noDataTitle: 'No Records Match Filter',
      noDataDesc: 'No reset events found matching your active filter criteria.',
    },

    heatmap: {
      title: '26-Week Reset Calendar Heatmap',
      subtitle: 'Mapping verified quota reset occurrences across the past 26 rolling weeks (182 days).',
      tooltipHover: '{date}: {count} verified reset event(s)',
      legendLow: 'No resets',
      legendHigh: 'Reset verified',
      hourAxisLabel: 'Week',
      dayAxisLabel: 'Day',
    },

    errors: {
      networkErrorTitle: 'Observatory Stream Interrupted',
      networkErrorDesc: 'Could not connect to the real-time telemetry server. Check your connection or retry.',
      retryButton: 'Reconnect Node',
      notFoundTitle: '404 - Metric Coordinates Not Found',
      notFoundDesc: 'The telemetry log or page parameter you requested does not exist in this sector.',
      backHomeButton: 'Return to Radar',
    },

    legal: {
      disclaimerTab: 'Disclaimer',
      privacyTab: 'Privacy Policy',
      dataAttributionTab: 'Data Attribution (CC BY 4.0)',
      openSourceLicenseNotice: 'Data feeds licensed under Creative Commons Attribution 4.0 International (CC BY 4.0).',
      allRightsReserved: 'Antigravity Resets Observatory. Community-maintained.',
    },
  },

  zh: {
    siteTitle: 'Antigravity Resets (反重力额度重置)',
    siteSubtitle: '深色极客风格实时观测站 · 实锤证据链与额度刷新周期监测',
    domainName: 'reset-antigravity.com',
    unofficialDisclaimerShort: '非 Google 官方项目。社区独立实测遥测站，与 Google 或 Alphabet 无任何关联。',
    loading: '正在连接遥测数据流...',
    refresh: '刷新监测状态',
    copySuccess: '监控站链接已成功复制到剪贴板！',
    copyFailed: '复制链接失败，请手动复制。',
    share: '分享观测雷达',
    saveImage: '保存数据海报',
    close: '关闭',
    confirm: '确认',
    cancel: '取消',

    nav: {
      telemetry: '实时遥测',
      countdown: '推算窗口',
      woodenFish: '求重置木鱼',
      subscribe: '重置预警',
      history: '证据链日志',
      heatmap: '周期热图',
      legal: '合规与条款',
      languageSwitch: '切换语言 / Language',
    },

    hero: {
      statusBadgeLive: '实时遥测探针在线',
      statusBadgeInvestigating: '多节点核验实锤证据中',
      statusBadgeOffline: '探针流待机中',
      lastResetTimeTitle: '最近一次实锤重置时间',
      lastResetTimeAgo: '记录于 {timeAgo}',
      evidenceChainTitle: '实锤证据链 (Empirical Evidence Chain)',
      evidenceChainDesc: '聚合 GitHub 提交记录、PR、Issue 反馈、自动化节点探测与社区上报等多源数据交叉三角印证。',
      evidenceLink: '查看实锤原始出处',
      evidenceSourceGithub: 'GitHub 提交与 Pull Request 追踪',
      evidenceSourceCommunity: '社区实测报告与节点反馈',
      evidenceSourceProbe: '自动化 API 周期探测探针',
      verifiedAt: '交叉核实完成时间：{timestamp}',
    },

    countdown: {
      title: '预计下次重置窗口',
      subtitle: '基于历史实测周期数据与滚动加权统计模型推算的参考区间。',
      days: '天',
      hours: '小时',
      minutes: '分',
      seconds: '秒',
      timeRemaining: '距离推算参考窗口剩余',
      statusLikelyActive: '额度消耗期（常规工作窗口）',
      statusPendingWindow: '即将进入历史推算重置窗口',
      statusResetImminent: '重置窗口内（随时可能触发刷新）',
      disclaimerBanner: '特别说明：倒计时与预计窗口系基于历史监测样本统计推算，仅供开发者日程规划参考，非 Google 或 Alphabet 官方之保证、SLA 承诺或直接合约义务。',
      estimatedWindow: '推算参考时间段',
      windowConfidence: '模型置信度：{percentage}%',
    },

    woodenFish: {
      title: '求重置·功德木鱼',
      subtitle: '敲电子木鱼，攒赛博功德，愿反重力额度光速重置，代码永无 Bug。',
      strikeButton: '敲击木鱼（求重置）',
      counterTotal: '全球累计敲击次数',
      counterPastHour: '近 1 小时敲击',
      strikesToday: '您今日已敲击',
      floatingPraise: [
        '额度 +1 ⚡',
        '功德 +1 🙏',
        'CD 急速缩短 🕒',
        '429 限流退散 🚀',
        'Token 洪流 🌊',
        '秒级重置 ✨',
        '反重力起飞 🌌',
        'Bug 自动修复 🐛',
        '服务器物理降温 ❄️'
      ],
      rateLimitNotice: '心诚则灵！指尖速率过快，歇口气再敲～',
      syncingStatus: '正在将敲击功德同步至全球网络...',
    },

    subscription: {
      title: '额度重置·秒级邮件预警',
      subtitle: '一旦多节点交叉证实额度完成重置，毫秒级推送邮件通知，助你抢先开工。',
      inputPlaceholder: 'developer@example.com',
      submitButton: '订阅重置提醒',
      submitting: '正在登记...',
      doubleOptInNotice: '严格执行双向确认（Double Opt-In），稍后会向您的邮箱发送激活链接。',
      successMessage: '激活邮件已发送！请前往您的邮箱查收并点击确认链接。',
      errorInvalidEmail: '请输入合法的电子邮箱地址。',
      errorServer: '通知服务器繁忙，请稍后重试。',
      errorAlreadySubscribed: '该邮箱已在订阅列表中。',
      privacyAssurance: '零垃圾邮件保证：仅在发生重置或重要系统预警时触发，邮件内支持一键永久退订，绝不出售或泄露您的数据。',
      webhookNotice: '支持 Webhook / Discord / Telegram 机器人接入？请参阅开发者文档。',
    },

    history: {
      title: '历史重置证据链日志',
      subtitle: '完整收录过往历次经交叉验证的重置事件、时间戳与证据来源存档。',
      tableHeaders: {
        timeUTC: '时间戳 (UTC)',
        timeLocal: '本地时间',
        interval: '实测周期差',
        confidence: '证据链可信度',
        evidenceSummary: '信号实锤摘要',
        proofLink: '原始凭据出处',
      },
      filterAll: '全部记录',
      filterConfirmed: '多方交叉证实 (100%)',
      filterCommunity: '社区多源报告',
      exportCardButton: '导出长图 / 凭据卡片',
      noDataTitle: '无符合筛选条件的记录',
      noDataDesc: '当前筛选维度下未检索到历史重置记录。',
    },

    heatmap: {
      title: '近 26 周重置日历热图',
      subtitle: '统计最近 26 周（182 天）全部经实测核实的官方配额重置事件分布。',
      tooltipHover: '{date}：记录到 {count} 次已核实重置事件',
      legendLow: '未重置',
      legendHigh: '已重置',
      hourAxisLabel: '周数',
      dayAxisLabel: '星期',
    },

    errors: {
      networkErrorTitle: '观测站遥测信号中断',
      networkErrorDesc: '无法连接到实时遥测节点。请检查您的网络连接或稍后重试。',
      retryButton: '重新连接节点',
      notFoundTitle: '404 - 遥测坐标不存在',
      notFoundDesc: '您访问的遥测记录、证据快照或页面在该扇区未找到。',
      backHomeButton: '返回观测雷达',
    },

    legal: {
      disclaimerTab: '免责声明 (Disclaimer)',
      privacyTab: '隐私政策 (Privacy Policy)',
      dataAttributionTab: '数据来源与署名 (CC BY 4.0)',
      openSourceLicenseNotice: '本站数据源及推算集合遵循知识共享署名 4.0 国际许可协议 (CC BY 4.0) 开源共享。',
      allRightsReserved: 'Antigravity Resets 极客观测站 · 社区自主维护。',
    },
  },
};

/**
 * Interpolation helper for string templates containing `{var}`
 */
export function formatString(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key) => {
    return values[key] !== undefined ? String(values[key]) : `{${key}}`;
  });
}

/**
 * Format relative time in a human-friendly format for a given locale
 */
export function formatRelativeTime(secondsAgo: number, locale: Locale): string {
  if (secondsAgo < 60) {
    return locale === 'zh' ? `${Math.floor(secondsAgo)} 秒前` : `${Math.floor(secondsAgo)}s ago`;
  }
  const minutes = Math.floor(secondsAgo / 60);
  if (minutes < 60) {
    return locale === 'zh' ? `${minutes} 分钟前` : `${minutes}m ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return locale === 'zh' ? `${hours} 小时前` : `${hours}h ago`;
  }
  const days = Math.floor(hours / 24);
  return locale === 'zh' ? `${days} 天前` : `${days}d ago`;
}
