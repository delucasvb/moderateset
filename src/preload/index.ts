import { contextBridge } from 'electron'

// ponytail: empty until milestone 2 adds the typed Api from src/shared/types.ts.
contextBridge.exposeInMainWorld('api', {})
