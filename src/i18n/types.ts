export interface FaqEntry {
  q: string;
  a: string;
}

export interface GuideSectionText {
  title: string;
  body?: string;
  bullets?: Array<{ lead: string; text: string }>;
}

export interface Translations {
  // Common / Meta (legacy keys preserved)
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

  // Header / Navigation (legacy keys preserved)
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

  // Hero Section (legacy keys preserved)
  hero: {
    statusBadgeLive: string;
    statusBadgeInvestigating: string;
    statusBadgeOffline: string;
    lastResetTimeTitle: string;
    lastResetTimeAgo: string;
    evidenceChainTitle: string;
    evidenceChainDesc: string;
    evidenceLink: string;
    evidenceSourceGithub: string;
    evidenceSourceCommunity: string;
    evidenceSourceProbe: string;
    verifiedAt: string;
  };

  // Countdown (legacy keys preserved)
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
    disclaimerBanner: string;
    estimatedWindow: string;
    windowConfidence: string;
  };

  // Wooden Fish (legacy keys preserved)
  woodenFish: {
    title: string;
    subtitle: string;
    strikeButton: string;
    counterTotal: string;
    counterPastHour: string;
    strikesToday: string;
    floatingPraise: string[];
    rateLimitNotice: string;
    syncingStatus: string;
  };

  // Subscription (legacy keys preserved)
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

  // History (legacy keys preserved)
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

  // Heatmap (legacy keys preserved)
  heatmap: {
    title: string;
    subtitle: string;
    tooltipHover: string;
    legendLow: string;
    legendHigh: string;
    hourAxisLabel: string;
    dayAxisLabel: string;
  };

  // Errors (legacy keys preserved)
  errors: {
    networkErrorTitle: string;
    networkErrorDesc: string;
    retryButton: string;
    notFoundTitle: string;
    notFoundDesc: string;
    backHomeButton: string;
  };

  // Legal (legacy keys preserved)
  legal: {
    disclaimerTab: string;
    privacyTab: string;
    dataAttributionTab: string;
    openSourceLicenseNotice: string;
    allRightsReserved: string;
  };

  // Structured UI copy across all 5 locales
  layout: {
    unofficialBadge: string;
    navPulse: string;
    navTimeline: string;
    navGuide: string;
    navAlerts: string;
    footerBadge: string;
    copyBadgeDefault: string;
    copyBadgeCopied: string;
    copyBadgeTitle: string;
    footerFaq: string;
    footerGuide: string;
    footerBankedReset: string;
    datasetName: string;
    datasetDesc: string;
    toggleThemeAria: string;
  };

  pages: {
    homeTitle: string;
    homeDesc: string;
    faqTitle: string;
    faqDesc: string;
    faqKicker: string;
    faqH1: string;
    faqIntro: string;
    backToDashboard: string;
    toGuideBtn: string;
    toFaqBtn: string;
    guideTitle: string;
    guideDesc: string;
    guideKicker: string;
    guideH1: string;
    guideIntro: string;
    privacyTitle: string;
    termsTitle: string;
  };

  banner: {
    plannedTag: string;
    sourceLink: string;
    watchTag: string;
    watchBody: string;
    watchFaqLink: string;
    dismissAria: string;
  };

  heroUi: {
    liveLabel: string;
    h1: string;
    subtitle: string;
    elapsedLabel: string;
    unitD: string;
    unitH: string;
    unitM: string;
    unitS: string;
    localTimeLabel: string;
    viewOnX: string;
    viewSource: string;
    answerYesPrefix: string;
    answerYesSuffix: string;
    answerNoTemplate: string; // {d}, {h}
  };

  countdownUi: {
    cardTitle: string;
    calculating: string;
    remainingLabel: string;
    progressLabel: string;
    medianTemplate: string; // {days}
    projectedRangeLabel: string;
    weeklyRolloverLabel: string;
    footnote: string;
    statusActive: string;
    statusImminent: string;
    statusWindowOpen: string;
    statusPastWindow: string;
    insideWindowLabel: string;
    pastWindowLabel: string;
    rolloverCycleTemplate: string; // {cycles}, {last}, {next}
    rolloverFirstTemplate: string; // {next}
    dayUnit: string;
  };

  personalTimer: {
    title: string;
    idleHint: string;
    stackedDesc: string;
    startBtn: string;
    restartBtn: string;
    clearBtn: string;
    readyText: string;
    runningTemplate: string; // {r5h}, {r7d}
    dayUnit: string;
  };

  heatmapUi: {
    title: string;
    eventsCountTemplate: string; // {n}
    activeDaysTemplate: string; // {n}
    medianTemplate: string; // {days}
    tab90d: string;
    tab26w: string;
    exportCard: string;
    generating: string;
    exported: string;
    days90Ago: string;
    today: string;
    weeks26Ago: string;
    less: string;
    more: string;
    todayArrow: string;
    latestResetBadge: string;
    noResetDay: string;
    noResetBadge: string;
    resetUnit: string;
    inspectLink: string;
    months: string[];
    posterKicker: string;
    posterTitle: string;
    posterSub: string;
    posterToday: string;
    posterStatTotal: string;
    posterStatMedian: string;
    posterStatDays: string;
    posterFooter: string;
  };

  worldMapUi: {
    kicker: string;
    title: string;
    litCountTemplate: string;
    legendLow: string;
    legendHigh: string;
    loadingText: string;
    defaultHint: string;
    tierHighLabel: string;
    tierMidLabel: string;
    tierLowLabel: string;
    unvisitedLabel: string;
    autoTrackNote: string;
    chipsLabel: string;
  };

  subscribeUi: {
    emailKicker: string;
    socialKicker: string;
    socialTitle: string;
    socialDesc: string;
    feedsLabel: string;
    badgeLinkLabel: string;
    nudgeTitle: string;
    nudgeBody: string;
    nudgeCloseAria: string;
    nudgePlaceholder: string;
    nudgeBtn: string;
    nudgeSending: string;
    verifiedSuccess: string;
    invalidEmail: string;
    confirmTitle: string;
    confirmBodyHtml: string;
    serviceUnavailable: string;
    networkTimeout: string;
    nudgeSent: string;
    nudgeFailed: string;
    activeCountTemplate: string; // {n}
    alreadySubscribed: string;
    siteXRole: string;
    previewBadge: string;
    previewSubject: string;
    previewSnippet: string;
    previewPerk1: string;
    previewPerk2: string;
    previewPerk3: string;
  };

  timelineUi: {
    kicker: string;
    filterAll: string;
    filterGlobal: string;
    filterPro: string;
    latestBadge: string;
    gapTemplate: string; // {days}
    archiveLink: string;
  };

  tapUi: {
    cardTitle: string;
    synced: string;
    syncing: string;
    buttonAria: string;
    buttonTitle: string;
    buttonBadge: string;
    globalPrayers: string;
    pastHour: string;
    description: string;
    defaultNote: string;
    cooldownNote: string;
    copyBtn: string;
    copiedBtn: string;
    shareX: string;
    praiseList: string[];
    shareTextTemplate: string; // {total}
  };

  faqSection: {
    kicker: string;
    heading: string;
    guideLink: string;
    faqPageLink: string;
    items: FaqEntry[];
  };

  heliumGuide: {
    kicker: string;
    statusPill: string;
    heading: string;
    subtitle: string;
    compareHeading: string;
    colModel: string;
    colCost: string;
    colThinking: string;
    colEfficiency: string;
    colBestFor: string;
    models: Array<{
      id: 'flash-lite' | 'helium' | 'hydrogen' | 'neon' | 'carbon';
      name: string;
      tag: string;
      cost: string;
      costSub: string;
      thinking: string;
      efficiency: string;
      bestFor: string;
    }>;
    tableFootnote: string;
    patternsHeading: string;
    patternsWarning: string;
    colPattern: string;
    colQuotaBurn: string;
    colHowItWorks: string;
    colSavingRule: string;
    patterns: Array<{
      id: 'single' | 'orchestrator' | 'subagents' | 'swarm' | 'workflow';
      name: string;
      burnLabel: string;
      burnTier: 'low' | 'sweet' | 'med';
      howItWorks: string;
      savingRule: string;
    }>;
    tipsHeading: string;
    tips: Array<{
      badge: string;
      title: string;
      body: string;
    }>;
    fullGuideCta: string;
    sourceNote: string;
  };

  guideContent: {
    s1Title: string;
    s1BodyHtml: string;
    s2Title: string;
    s2BodyHtml: string;
    s3Title: string;
    s3Body: string;
    s4Title: string;
    s4Body: string;
    s5Title: string;
    s5Bullets: Array<{ lead: string; text: string }>;
    s6Title: string;
    s6Bullets: Array<{ lead: string; textHtml: string }>;
  };

  legalPages: {
    effectiveDate: string;
    backToRadar: string;
    privacyKicker: string;
    privacyH1: string;
    privacySections: Array<{ num: string; title: string; body?: string; callout?: string; bullets?: Array<{ lead: string; text: string }> }>;
    termsKicker: string;
    termsH1: string;
    termsSections: Array<{ num: string; title: string; accent: 'amber' | 'emerald'; callout?: string; body?: string; body2?: string; bullets?: Array<{ lead: string; text: string }>; codeBox?: string }>;
  };

  resetDetailPage: {
    titleTemplate: string; // {date}
    descTemplate: string; // {date}, {summary}
    breadcrumbHome: string;
    breadcrumbArchive: string;
    kickerTemplate: string; // {num}
    h1Template: string; // {date}
    verifiedLabel: string;
    timestampUtcLabel: string;
    timestampLocalLabel: string;
    scopeLabel: string;
    authorLabel: string;
    intervalLabel: string;
    firstRecordedLabel: string;
    intervalDaysTemplate: string; // {days}
    snowflakeLabel: string;
    summaryHeading: string;
    sourceBtn: string;
    prevResetLabel: string;
    nextResetLabel: string;
    allResetsBtn: string;
    bankedGuideCta: string;
    subscribeCta: string;
    analysisHeading: string;
    cadenceBaselineBody: string; // {date}, {author}, {total}
    cadenceFasterBody: string; // {date}, {num}, {total}, {gap}, {median}, {prevDate}
    cadenceTypicalBody: string; // {date}, {num}, {total}, {gap}, {median}, {prevDate}
    cadenceSlowerBody: string; // {date}, {num}, {total}, {gap}, {median}, {prevDate}
    scopeHeading: string;
    scopeDetailAll: string;
    scopeDetailPro: string;
    scopeDetailGlobal: string;
    provenanceHeading: string;
    provenanceBody: string; // {snowflake}, {utc}
    nearbyHeading: string;
    nearbySub: string;
    nearbyColDate: string;
    nearbyColScope: string;
    nearbyColGap: string;
    nearbyColSummary: string;
    nearbyCurrentTag: string;
    checklistHeading: string;
    checklistItems: Array<{ lead: string; text: string }>;
    postDec2026Note: string;
    preDec2026Note: string;
    guideLinkLabel: string;
    faqLinkLabel: string;
  };

  bankedResetPage: {
    title: string;
    desc: string;
    kicker: string;
    h1: string;
    intro: string;
    quickTakeawaysTitle: string;
    quickTakeaways: Array<{ label: string; value: string; note: string }>;
    matrixTitle: string;
    matrixIntro: string;
    colMechanism: string;
    colTrigger: string;
    colAffectsWeekly: string;
    colBestUse: string;
    matrixRows: Array<{
      name: string;
      badge: string;
      trigger: string;
      affectsWeekly: string;
      bestUse: string;
    }>;
    positiveRuleTitle: string;
    positiveRuleBody: string;
    playbookTitle: string;
    playbookBullets: Array<{ lead: string; text: string }>;
    recentArchivesTitle: string;
    recentArchivesSub: string;
    faqTitle: string;
    faqs: Array<{ q: string; a: string }>;
  };

  support: {
    barBadge: string;
    barCopy: string;
    buttonLabel: string;
    modalTitle: string;
    modalSubtitle: string;
    qrAlt: string;
    qrHint: string;
    githubStarLabel: string;
    closeLabel: string;
  };

  newYearUi: {
    tzNames: {
      akl: string;
      syd: string;
      tyo: string;
      bjs: string;
      bkk: string;
      del: string;
      dxb: string;
      par: string;
      lon: string;
      rio: string;
      nyc: string;
      sfo: string;
    };
    mapHint: string;
    nextUpPrefix: string;
    justEnteredTemplate: string; // {city}
    allEnteredLabel: string;
    progressTemplate: string; // {done}, {total}
    enteredBadge: string;
    salvoBtn: string;
    reopenAria: string;
    nyeBadge: string;
    nyeTitle: string;
    nyeBody: string;
    nyeCountdownPrefix: string;
    moodPrompt: string;
    moodGoodLabel: string;
    moodGoodReply: string;
    moodSteadyLabel: string;
    moodSteadyReply: string;
    moodTiredLabel: string;
    moodTiredReply: string;
    nyeDismissBtn: string;
    ny2027Badge: string;
    ny2027Title: string;
    ny2027Body: string;
    continuityGood: string;
    continuitySteady: string;
    continuityTired: string;
    fortuneBtn: string;
    fortuneAgainBtn: string;
    fortuneTag: string;
    fortunes: string[];
    ny2027DismissBtn: string;
    closeAria: string;
  };

  chatRoomUi: {
    kicker: string;
    livePill: string;
    onlineTemplate: string; // {count}
    title: string;
    subtitle: string;
    perk1: string;
    perk2: string;
    perk3: string;
    ctaPrimary: string;
    ctaGlobal: string;
    domainHint: string;
  };
}
