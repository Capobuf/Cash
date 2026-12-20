import { contextBridge, ipcRenderer } from 'electron';
import { IPC, type CashNativeApi } from '../shared/ipc';

const api: CashNativeApi = {
  backup: {
    getState: () => ipcRenderer.invoke(IPC.backupState),
    configure: (input) => ipcRenderer.invoke(IPC.backupConfigure, input),
    selectDirectory: () => ipcRenderer.invoke(IPC.backupSelectDirectory),
    recreateDirectory: () => ipcRenderer.invoke(IPC.backupRecreateDirectory),
    run: () => ipcRenderer.invoke(IPC.backupRun),
    verify: (id) => ipcRenderer.invoke(IPC.backupVerify, id),
    verifyFile: () => ipcRenderer.invoke(IPC.backupVerifyFile),
    restore: (id) => ipcRenderer.invoke(IPC.backupRestore, id),
    openFolder: () => ipcRenderer.invoke(IPC.backupOpenFolder),
    reveal: (id) => ipcRenderer.invoke(IPC.backupReveal, id),
    onState: (listener) => {
      const wrapped = (
        _event: Electron.IpcRendererEvent,
        state: Parameters<typeof listener>[0],
      ) => listener(state);
      ipcRenderer.on(IPC.backupChanged, wrapped);
      return () => ipcRenderer.removeListener(IPC.backupChanged, wrapped);
    },
  },
  shared: {
    getState: () => ipcRenderer.invoke(IPC.sharedState),
    selectFolder: () => ipcRenderer.invoke(IPC.sharedSelectFolder),
    sync: () => ipcRenderer.invoke(IPC.sharedSync),
    disable: () => ipcRenderer.invoke(IPC.sharedDisable),
    onState: (listener) => {
      const wrapped = (
        _event: Electron.IpcRendererEvent,
        state: Parameters<typeof listener>[0],
      ) => listener(state);
      ipcRenderer.on(IPC.sharedChanged, wrapped);
      return () => ipcRenderer.removeListener(IPC.sharedChanged, wrapped);
    },
  },
  database: {
    getState: () => ipcRenderer.invoke(IPC.databaseState),
    copyDiagnostics: () => ipcRenderer.invoke(IPC.diagnosticsCopy),
    exportDiagnostics: () => ipcRenderer.invoke(IPC.diagnosticsExport),
    onState: (listener) => {
      const wrapped = (
        _event: Electron.IpcRendererEvent,
        state: Parameters<typeof listener>[0],
      ) => listener(state);
      ipcRenderer.on(IPC.databaseChanged, wrapped);
      return () => ipcRenderer.removeListener(IPC.databaseChanged, wrapped);
    },
  },
  bankExpenses: {
    importFile: (bank) => ipcRenderer.invoke(IPC.bankExpenseImport, bank),
  },
  archive: {
    create: (document) => ipcRenderer.invoke(IPC.archiveCreate, document),
    open: () => ipcRenderer.invoke(IPC.archiveOpen),
    openLast: () => ipcRenderer.invoke(IPC.archiveOpenLast),
    save: (path, document, token) =>
      ipcRenderer.invoke(IPC.archiveSave, path, document, token),
    saveRecovery: (document) =>
      ipcRenderer.invoke(IPC.archiveRecovery, document),
    inspect: (path) => ipcRenderer.invoke(IPC.archiveInspect, path),
  },
  credentials: {
    hasFicToken: () => ipcRenderer.invoke(IPC.tokenHas),
  },
  mimit: {
    latestFuelPrice: (input) => ipcRenderer.invoke(IPC.mimitFuel, input),
  },
  ors: {
    hasApiKey: () => ipcRenderer.invoke(IPC.orsHasKey),
    setApiKey: (apiKey) => ipcRenderer.invoke(IPC.orsSetKey, apiKey),
    verify: () => ipcRenderer.invoke(IPC.orsVerify),
    searchAddress: (address) => ipcRenderer.invoke(IPC.orsSearch, address),
    reverseCoordinates: (coordinates) =>
      ipcRenderer.invoke(IPC.orsReverse, coordinates),
    route: (input) => ipcRenderer.invoke(IPC.orsRoute, input),
  },
  fic: {
    getQuota: () => ipcRenderer.invoke(IPC.ficQuota),
    onQuota: (listener) => {
      const wrapped = (
        _event: Electron.IpcRendererEvent,
        observation: Parameters<typeof listener>[0],
      ) => listener(observation);
      ipcRenderer.on(IPC.ficQuotaChanged, wrapped);
      return () => ipcRenderer.removeListener(IPC.ficQuotaChanged, wrapped);
    },
    verifyPermissions: (input) =>
      ipcRenderer.invoke(IPC.ficVerifyPermissions, input),
    syncFinancialData: (input) =>
      ipcRenderer.invoke(IPC.ficFinancialSync, input),
    setupInfo: () => ipcRenderer.invoke(IPC.ficSetupInfo),
    setClientId: (clientId) => ipcRenderer.invoke(IPC.ficSetClientId, clientId),
    listCompaniesForActivation: (token) =>
      ipcRenderer.invoke(IPC.ficWizardCompanies, token),
    listProductsForActivation: (input) =>
      ipcRenderer.invoke(IPC.ficWizardProducts, input),
    completeActivation: (input) =>
      ipcRenderer.invoke(IPC.ficWizardActivate, input),
    previewActivation: (input) =>
      ipcRenderer.invoke(IPC.ficWizardPreview, input),
    removeLink: (input) => ipcRenderer.invoke(IPC.ficRemoveLink, input),
    searchClients: (input) => ipcRenderer.invoke(IPC.ficClients, input),
    createClient: (input) => ipcRenderer.invoke(IPC.ficCreateClient, input),
    getClientDetails: (input) =>
      ipcRenderer.invoke(IPC.ficClientDetails, input),
    verifyProduct: (input) => ipcRenderer.invoke(IPC.ficProduct, input),
    exportQuote: (input) => ipcRenderer.invoke(IPC.ficExport, input),
    searchProducts: (input) => ipcRenderer.invoke(IPC.ficSearchProducts, input),
  },
  updates: {
    getStatus: () => ipcRenderer.invoke(IPC.updateStatus),
    check: () => ipcRenderer.invoke(IPC.updateCheck),
    download: () => ipcRenderer.invoke(IPC.updateDownload),
    install: () => ipcRenderer.invoke(IPC.updateInstall),
    openReleases: () => ipcRenderer.invoke(IPC.updateOpenReleases),
    onStatus: (listener) => {
      const wrapped = (
        _event: Electron.IpcRendererEvent,
        status: Parameters<typeof listener>[0],
      ) => listener(status);
      ipcRenderer.on(IPC.updateChanged, wrapped);
      return () => ipcRenderer.removeListener(IPC.updateChanged, wrapped);
    },
  },
  setDirty: (dirty) => ipcRenderer.send(IPC.appDirty, dirty),
  onExternalChange: (listener) => {
    const wrapped = (
      _event: Electron.IpcRendererEvent,
      error: Parameters<typeof listener>[0],
    ) => listener(error);
    ipcRenderer.on(IPC.appExternal, wrapped);
    return () => ipcRenderer.removeListener(IPC.appExternal, wrapped);
  },
  onArchiveReloaded: (listener) => {
    const wrapped = (
      _event: Electron.IpcRendererEvent,
      session: Parameters<typeof listener>[0],
    ) => listener(session);
    ipcRenderer.on(IPC.appArchiveReloaded, wrapped);
    return () => ipcRenderer.removeListener(IPC.appArchiveReloaded, wrapped);
  },
  onCloseRequested: (listener) => {
    const wrapped = () => listener();
    ipcRenderer.on(IPC.appCloseRequested, wrapped);
    return () => ipcRenderer.removeListener(IPC.appCloseRequested, wrapped);
  },
  resolveClose: (choice) => ipcRenderer.send(IPC.appResolveClose, choice),
};

contextBridge.exposeInMainWorld('cash', api);
