// Owner: Time And Time Studio
// Date: 2026-09-22 20:55 +0700

const fs = require('fs');
const path = require('path');

function loadApiJson(filename) {
  const apiPath = path.join(__dirname, '..', filename);
  
  if (!fs.existsSync(apiPath)) {
    return null;
  }

  try {
    const content = fs.readFileSync(apiPath, 'utf-8');
    const data = JSON.parse(content);
    return data;
  } catch (err) {
    console.warn('Failed to load ' + filename + ':', err.message);
    return null;
  }
}

function mergeApiData(tmeApi, tslApi) {
  const merged = {
    name: 'TME + TSL API',
    description: 'Combined TME runtime and TSL library API reference',
    items: []
  };

  if (tmeApi && tmeApi.items) {
    merged.items = merged.items.concat(tmeApi.items);
  }

  if (tslApi && tslApi.items) {
    merged.items = merged.items.concat(tslApi.items);
  }

  return merged;
}

function englishText(value, fallback = '') {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') return value.en || fallback;
  return fallback;
}

function localizedFile(base, lang) {
  const code = String(lang || '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (!code || code === 'en') return base;
  const dot = base.lastIndexOf('.');
  const candidate = dot > 0 ? base.slice(0, dot) + '.' + code + base.slice(dot) : base + '.' + code;
  return fs.existsSync(path.join(__dirname, '..', candidate)) ? candidate : base;
}

function getApiCompletionItems(projectPath, lang) {
  const tmeApi = loadApiJson(localizedFile('api.json', lang));
  const tslApi = loadApiJson(localizedFile('tsl-api.json', lang));
  const merged = mergeApiData(tmeApi, tslApi);

  const completionItems = [];

  for (const item of merged.items) {
    const hasParams = item.parameters && item.parameters.length > 0;
    const kind = hasParams ? 'function' : 'property';
    const detailLabel = hasParams ? 'function' : 'property';
    const desc = englishText(item.description);
    const rd = englishText(item.returnDesc, 'No return value');
    const base = {
      label: item.name,
      kind: kind,
      detail: detailLabel,
      signature: item.signature || '',
      description: desc,
      returnDesc: rd
    };
    if (hasParams) {
      base.parameters = (item.parameters || []).map(p => {
        const pd = englishText(p.description);
        return { name: p.name, type: p.type, required: p.required || false, description: pd };
      });
    }
    completionItems.push(base);
  }

  return completionItems;
}

function getApiSignature(projectPath, functionName, lang) {
  const tmeApi = loadApiJson(localizedFile('api.json', lang));
  const tslApi = loadApiJson(localizedFile('tsl-api.json', lang));
  const merged = mergeApiData(tmeApi, tslApi);

  for (const item of merged.items) {
    if (item.name === functionName) {
      return {
        name: item.name,
        signature: item.signature || '',
        parameters: (item.parameters || []).map(p => ({
          name: p.name,
          type: p.type,
          required: p.required || false,
          description: englishText(p.description)
        })),
        description: englishText(item.description)
      };
    }
  }

  return null;
}

function getApiHover(projectPath, symbolName) {
  const signature = getApiSignature(projectPath, symbolName);
  if (!signature) return null;

  return {
    name: signature.name,
    signature: signature.signature,
    description: signature.description,
    parameters: signature.parameters
  };
}

function getTslApiItems(lang) {
  const tslApi = loadApiJson(localizedFile('tsl-api.json', lang));
  if (!tslApi || !tslApi.items) return [];
  return tslApi.items;
}

function getTmeApiItems(lang) {
  const tmeApi = loadApiJson(localizedFile('api.json', lang));
  if (!tmeApi || !tmeApi.items) return [];
  return tmeApi.items;
}

module.exports = { loadApiJson, localizedFile, mergeApiData, getApiCompletionItems, getApiSignature, getApiHover, getTslApiItems, getTmeApiItems };
