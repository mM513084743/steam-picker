// ==UserScript==
// @name         Steam 家庭库导出（Steam 游戏抽选器）
// @namespace    steam-picker
// @version      0.2.0
// @description  在 Steam 商店页面添加导出按钮。使用当前登录状态查询游戏库，必要时向 Steam 请求续期。下载的 JSON 含账号和游戏信息，请勿分享。
// @match        https://store.steampowered.com/*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

"use strict";
(() => {
  // src/core/protobuf.ts
  var textEncoder = new TextEncoder();
  var textDecoder = new TextDecoder("utf-8");
  function encodeVarint(value) {
    let v = BigInt(value);
    if (v < 0n) throw new Error("varint \u4E0D\u652F\u6301\u8D1F\u6570");
    const bytes = [];
    do {
      let b = Number(v & 0x7fn);
      v >>= 7n;
      if (v) b |= 128;
      bytes.push(b);
    } while (v);
    return bytes;
  }
  function fieldTag(field, wire) {
    return encodeVarint(BigInt(field) << 3n | BigInt(wire));
  }
  function varintField(field, value) {
    return [...fieldTag(field, 0), ...encodeVarint(value)];
  }
  function boolField(field, value) {
    return varintField(field, value ? 1 : 0);
  }
  function fixed64Field(field, value) {
    let v = BigInt(value);
    const bytes = [...fieldTag(field, 1)];
    for (let i = 0; i < 8; i++) {
      bytes.push(Number(v & 0xffn));
      v >>= 8n;
    }
    return bytes;
  }
  function stringField(field, value) {
    const data = textEncoder.encode(value);
    return [...fieldTag(field, 2), ...encodeVarint(data.length), ...data];
  }
  function bytesToBase64(bytes) {
    let binary = "";
    const chunk = 32768;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }
  function decodeMessage(bytes) {
    const fields = /* @__PURE__ */ new Map();
    let pos = 0;
    function readVarint() {
      let result = 0n;
      let shift = 0n;
      while (pos < bytes.length) {
        const b = bytes[pos++];
        result |= BigInt(b & 127) << shift;
        if (!(b & 128)) return result;
        shift += 7n;
        if (shift > 70n) throw new Error("protobuf varint \u8FC7\u957F");
      }
      throw new Error("protobuf varint \u88AB\u622A\u65AD");
    }
    while (pos < bytes.length) {
      const tag = readVarint();
      const field = Number(tag >> 3n);
      const wire = Number(tag & 7n);
      let entry;
      if (wire === 0) {
        entry = { wire, value: readVarint() };
      } else if (wire === 1) {
        if (pos + 8 > bytes.length) throw new Error("protobuf fixed64 \u88AB\u622A\u65AD");
        const raw = bytes.subarray(pos, pos + 8);
        pos += 8;
        let value = 0n;
        for (let i = 7; i >= 0; i--) value = value << 8n | BigInt(raw[i]);
        entry = { wire, value, bytes: raw };
      } else if (wire === 2) {
        const len = Number(readVarint());
        if (!Number.isFinite(len) || len < 0 || pos + len > bytes.length) {
          throw new Error("protobuf \u957F\u5EA6\u5B57\u6BB5\u88AB\u622A\u65AD");
        }
        entry = { wire, bytes: bytes.subarray(pos, pos + len) };
        pos += len;
      } else if (wire === 5) {
        if (pos + 4 > bytes.length) throw new Error("protobuf fixed32 \u88AB\u622A\u65AD");
        entry = { wire, bytes: bytes.subarray(pos, pos + 4) };
        pos += 4;
      } else {
        throw new Error(`\u4E0D\u652F\u6301\u7684 protobuf wire type ${wire}`);
      }
      const list = fields.get(field);
      if (list) list.push(entry);
      else fields.set(field, [entry]);
    }
    return fields;
  }
  function firstVarint(fields, field, fallback = null) {
    for (const entry of fields.get(field) ?? []) {
      if ((entry.wire === 0 || entry.wire === 1) && entry.value !== void 0) return entry.value;
    }
    return fallback;
  }
  function firstString(fields, field, fallback = "") {
    for (const entry of fields.get(field) ?? []) {
      if (entry.wire === 2 && entry.bytes) return textDecoder.decode(entry.bytes);
    }
    return fallback;
  }
  function repeatedIds(fields, field) {
    const ids = [];
    for (const entry of fields.get(field) ?? []) {
      if (entry.wire === 0 || entry.wire === 1) {
        if (entry.value !== void 0) ids.push(entry.value.toString());
      } else if (entry.wire === 2 && entry.bytes) {
        const raw = entry.bytes;
        let parsedFixed = [];
        if (raw.length > 0 && raw.length % 8 === 0) {
          for (let i = 0; i < raw.length; i += 8) {
            let v = 0n;
            for (let j = 7; j >= 0; j--) v = v << 8n | BigInt(raw[i + j]);
            parsedFixed.push(v.toString());
          }
        }
        const looksLikeSteamIds = parsedFixed.length > 0 && parsedFixed.every((id) => /^7656\d{13}$/.test(id));
        if (looksLikeSteamIds) {
          ids.push(...parsedFixed);
        } else {
          let pos = 0;
          while (pos < raw.length) {
            let result = 0n;
            let shift = 0n;
            let complete = false;
            while (pos < raw.length) {
              const b = raw[pos++];
              result |= BigInt(b & 127) << shift;
              if (!(b & 128)) {
                complete = true;
                break;
              }
              shift += 7n;
            }
            if (!complete) break;
            ids.push(result.toString());
          }
        }
      }
    }
    return ids;
  }

  // src/core/familyGateway.ts
  var GatewayError = class extends Error {
    code;
    diagnostics;
    constructor(code, message, diagnostics = []) {
      super(message);
      this.name = "GatewayError";
      this.code = code;
      this.diagnostics = diagnostics;
    }
  };
  var textDecoder2 = new TextDecoder("utf-8", { fatal: false });
  function encodeGroupRequest(steamId) {
    return new Uint8Array([...varintField(1, steamId), ...boolField(2, true)]);
  }
  function encodeSharedAppsRequest(familyGroupId, steamId, encoding) {
    const idField = encoding === "fixed64" ? fixed64Field : varintField;
    return new Uint8Array([
      ...idField(1, familyGroupId),
      // family_groupid
      ...boolField(2, true),
      // include_own
      ...boolField(3, true),
      // include_excluded
      ...boolField(4, true),
      // include_free
      ...stringField(5, "schinese"),
      // language
      ...varintField(6, 1e4),
      // max_apps
      ...boolField(7, false),
      // include_non_games
      ...idField(8, steamId)
      // steamid
    ]);
  }
  function parseFamilyGroup(bytes) {
    const fields = decodeMessage(bytes);
    const familyGroupId = firstVarint(fields, 1);
    const isNotMember = firstVarint(fields, 2, 0n) !== 0n;
    const members = [];
    const groupEntry = (fields.get(8) ?? []).find((e) => e.wire === 2);
    if (groupEntry?.bytes) {
      const group = decodeMessage(groupEntry.bytes);
      for (const memberEntry of group.get(2) ?? []) {
        if (memberEntry.wire !== 2 || !memberEntry.bytes) continue;
        const member = decodeMessage(memberEntry.bytes);
        const steamid = firstVarint(member, 1);
        if (steamid) {
          members.push({
            steamid: steamid.toString(),
            role: Number(firstVarint(member, 2, 0n)),
            time_joined: Number(firstVarint(member, 3, 0n))
          });
        }
      }
    }
    return {
      familyGroupId: familyGroupId?.toString() ?? "",
      isNotMember,
      members,
      rawFieldNumbers: [...fields.keys()].sort((a, b) => a - b)
    };
  }
  function parseSharedApps(bytes, mySteamId) {
    const fields = decodeMessage(bytes);
    const apps = [];
    for (const entry of fields.get(1) ?? []) {
      if (entry.wire !== 2 || !entry.bytes) continue;
      const app = decodeMessage(entry.bytes);
      const appid = Number(firstVarint(app, 1, 0n));
      if (!Number.isInteger(appid) || appid <= 0) continue;
      const ownerSteamIds = repeatedIds(app, 2);
      apps.push({
        appid,
        name: firstString(app, 6),
        sort_as: firstString(app, 7),
        owner_steamids: ownerSteamIds,
        ...ownerSteamIds.length ? {} : { owner_unknown: true },
        owned_by_me: ownerSteamIds.includes(mySteamId),
        exclude_reason: Number(firstVarint(app, 10, 0n)),
        rt_time_acquired: Number(firstVarint(app, 11, 0n)),
        rt_last_played: Number(firstVarint(app, 12, 0n)),
        rt_playtime_raw: Number(firstVarint(app, 13, 0n)),
        app_type: Number(firstVarint(app, 14, 0n))
      });
    }
    return apps;
  }
  function looksLikeHtml(contentType, bytes) {
    if (contentType.includes("text/html") || contentType.includes("application/xhtml")) return true;
    const head = textDecoder2.decode(bytes.subarray(0, 64)).trimStart().toLowerCase();
    return head.startsWith("<!doctype html") || head.startsWith("<html") || head.startsWith("<");
  }
  function combineUrl(baseUrl, path) {
    if (!baseUrl) return path;
    return new URL(path, baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`).toString();
  }
  async function fetchWithTimeout(fetchImpl, url, options, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(url, { ...options, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }
  async function callUm(fetchImpl, baseUrl, service, method, requestBytes, timeoutMs = 25e3) {
    const encoded = bytesToBase64(requestBytes);
    const path = `/um/${service}/${method}/`;
    const url = (suffix = "") => combineUrl(baseUrl, path) + suffix;
    const attempts = [
      {
        label: "GET query",
        url: url(`?input_protobuf_encoded=${encodeURIComponent(encoded)}`),
        init: { method: "GET", credentials: "include", cache: "no-store" }
      },
      {
        label: "POST form",
        url: url(),
        init: {
          method: "POST",
          credentials: "include",
          cache: "no-store",
          body: new URLSearchParams({ input_protobuf_encoded: encoded })
        }
      }
    ];
    const diagnostics = [];
    let sawAuthFailure = false;
    let sawNetworkFailure = false;
    for (const attempt of attempts) {
      try {
        const response = await fetchWithTimeout(
          fetchImpl,
          attempt.url,
          {
            ...attempt.init,
            headers: { Accept: "application/octet-stream" }
          },
          timeoutMs
        );
        const buffer = new Uint8Array(await response.arrayBuffer());
        const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
        const html = looksLikeHtml(contentType, buffer);
        const diag = {
          service,
          method,
          attempt: attempt.label,
          status: response.status,
          contentType,
          bytes: buffer.length,
          redirected: response.redirected,
          finalUrl: response.url ? response.url.slice(0, 200) : void 0
        };
        if (html) {
          diag.preview = textDecoder2.decode(buffer.subarray(0, 120)).replace(/\s+/g, " ").slice(0, 120);
        }
        diagnostics.push(diag);
        if (response.status === 401 || response.status === 403) {
          sawAuthFailure = true;
          continue;
        }
        if (html) {
          sawAuthFailure = true;
          continue;
        }
        if (response.ok && buffer.length > 0) {
          return { bytes: buffer, attempt: attempt.label, diagnostics };
        }
      } catch (error) {
        sawNetworkFailure = true;
        diagnostics.push({
          service,
          method,
          attempt: attempt.label,
          error: error instanceof Error ? `${error.name}: ${error.message}` : String(error)
        });
      }
    }
    if (sawAuthFailure) {
      throw new GatewayError(
        "session_expired",
        `${service}/${method} \u8FD4\u56DE\u767B\u5F55\u9875\u9762\u6216 401\uFF0CSteam \u4F1A\u8BDD\u65E0\u6548/\u5DF2\u8FC7\u671F`,
        diagnostics
      );
    }
    if (sawNetworkFailure) {
      throw new GatewayError("network", `\u8BF7\u6C42 ${service}/${method} \u5931\u8D25\uFF1A\u65E0\u6CD5\u8FDE\u63A5 Steam \u5546\u5E97`, diagnostics);
    }
    throw new GatewayError("invalid_response", `${service}/${method} \u672A\u8FD4\u56DE protobuf \u6570\u636E`, diagnostics);
  }
  function defaultSleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
  async function runOnce(deps) {
    const { fetchImpl, steamId, baseUrl, timeoutMs, now, onProgress } = deps;
    if (!/^7656\d{13}$/.test(steamId)) {
      throw new GatewayError("parse", "SteamID64 \u683C\u5F0F\u4E0D\u6B63\u786E");
    }
    onProgress?.("\u8BFB\u53D6 Steam \u5BB6\u5EAD\u4FE1\u606F\u2026\u2026");
    const groupResult = await callUm(
      fetchImpl,
      baseUrl,
      "FamilyGroups",
      "GetFamilyGroupForUser",
      encodeGroupRequest(steamId),
      timeoutMs
    );
    let group;
    try {
      group = parseFamilyGroup(groupResult.bytes);
    } catch (error) {
      throw new GatewayError("parse", `\u89E3\u6790 Steam \u5BB6\u5EAD\u54CD\u5E94\u5931\u8D25\uFF1A${error instanceof Error ? error.message : String(error)}`, groupResult.diagnostics);
    }
    if (!group.familyGroupId || group.familyGroupId === "0" || group.isNotMember) {
      throw new GatewayError("no_family_group", "\u63A5\u53E3\u5DF2\u54CD\u5E94\uFF0C\u4F46\u5F53\u524D\u8D26\u53F7\u6CA1\u6709 Steam \u5BB6\u5EAD\uFF0C\u6216\u672A\u88AB\u8BC6\u522B\u4E3A\u6210\u5458", groupResult.diagnostics);
    }
    const variants = [];
    const variantErrors = [];
    const encodings = ["fixed64", "varint"];
    for (const encoding of encodings) {
      try {
        onProgress?.(`\u8BFB\u53D6\u5171\u4EAB\u6E38\u620F\u5E93\uFF08${encoding}\uFF09\u2026`);
        const request = encodeSharedAppsRequest(group.familyGroupId, steamId, encoding);
        const result = await callUm(fetchImpl, baseUrl, "FamilyGroups", "GetSharedLibraryApps", request, timeoutMs);
        const apps2 = parseSharedApps(result.bytes, steamId);
        variants.push({ encoding, transport: result.attempt, diagnostics: result.diagnostics, apps: apps2 });
        if (apps2.length > 0) break;
        variantErrors.push({ encoding, transport: result.attempt, diagnostics: result.diagnostics, error: "\u8FD4\u56DE 0 \u4E2A\u5E94\u7528" });
      } catch (error) {
        if (error instanceof GatewayError && (error.code === "session_expired" || error.code === "network")) throw error;
        variantErrors.push({
          encoding,
          error: error instanceof Error ? error.message : String(error),
          diagnostics: error instanceof GatewayError ? error.diagnostics : []
        });
      }
    }
    const best = variants.filter((v) => v.apps.length > 0).sort((a, b) => b.apps.length - a.apps.length)[0];
    if (!best) {
      const networkOnly = variantErrors.length > 0 && variantErrors.every((v) => /失败/.test(v.error ?? "") && /连接|network|fetch|abort|timeout/i.test(v.error ?? ""));
      if (networkOnly) {
        throw new GatewayError("network", "\u8BFB\u53D6\u5171\u4EAB\u6E38\u620F\u5E93\u5931\u8D25\uFF1A\u65E0\u6CD5\u8FDE\u63A5 Steam \u5546\u5E97", variantErrors.flatMap((v) => v.diagnostics));
      }
      throw new GatewayError("empty_library", "Steam \u5BB6\u5EAD\u63A5\u53E3\u5DF2\u8C03\u7528\uFF0C\u4F46\u6CA1\u6709\u8BFB\u53D6\u5230\u4EFB\u4F55\u5171\u4EAB\u6E38\u620F", variantErrors.flatMap((v) => v.diagnostics));
    }
    const apps = best.apps;
    const own = apps.filter((a) => a.owned_by_me);
    const familyOnly = apps.filter((a) => !a.owned_by_me && a.owner_steamids.length > 0);
    const playableFamilyOnly = familyOnly.filter((a) => a.exclude_reason === 0);
    const excluded = apps.filter((a) => a.exclude_reason !== 0);
    const summary = {
      total_apps: apps.length,
      owned_by_me: own.length,
      family_only: familyOnly.length,
      owner_unknown: apps.length - own.length - familyOnly.length,
      playable_family_only: playableFamilyOnly.length,
      excluded_or_unavailable: excluded.length,
      member_count: group.members.length,
      id_encoding_used: best.encoding,
      transport_used: best.transport,
      sample_family_only: playableFamilyOnly.slice(0, 10).map((a) => ({ appid: a.appid, name: a.name }))
    };
    const diagnostics = [
      ...variants.map(({ apps: _apps, ...rest }) => rest),
      ...variantErrors
    ];
    const report = {
      export_kind: "steam-picker-family-v1",
      generated_at: now().toISOString(),
      steamid: steamId,
      family_groupid: group.familyGroupId,
      family_name: "",
      members: group.members,
      summary,
      apps,
      diagnostics
    };
    const warnings = [];
    if (best.encoding !== "fixed64") warnings.push("\u56FA\u5B9A 64 \u4F4D\u7F16\u7801\u672A\u8FD4\u56DE\u6570\u636E\uFF0C\u5DF2\u56DE\u9000\u5230 varint \u7F16\u7801");
    if (apps.some((a) => a.owner_steamids.length === 0)) warnings.push("\u90E8\u5206\u5E94\u7528\u6CA1\u6709\u6240\u6709\u8005\u4FE1\u606F");
    if (summary.total_apps < 50) warnings.push(`\u5171\u4EAB\u5E93\u4EC5\u8FD4\u56DE ${summary.total_apps} \u4E2A\u5E94\u7528\uFF0C\u6570\u91CF\u504F\u5C11\uFF0C\u8BF7\u6838\u5BF9`);
    return { report, encoding: best.encoding, transport: best.transport, diagnostics, warnings };
  }
  async function runFamilyExport(deps) {
    const normalized = {
      fetchImpl: deps.fetchImpl,
      steamId: deps.steamId,
      baseUrl: deps.baseUrl ?? "https://store.steampowered.com",
      timeoutMs: deps.timeoutMs ?? 25e3,
      now: deps.now ?? (() => /* @__PURE__ */ new Date()),
      onProgress: deps.onProgress
    };
    const retryDelayMs = deps.retryDelayMs ?? 1500;
    let refreshed = false;
    let networkRetried = false;
    for (; ; ) {
      try {
        return await runOnce(normalized);
      } catch (error) {
        if (error instanceof GatewayError && error.code === "session_expired" && !refreshed && deps.refreshSession) {
          refreshed = true;
          deps.onProgress?.("\u4F1A\u8BDD\u5DF2\u8FC7\u671F\uFF0C\u5C1D\u8BD5\u5237\u65B0\u767B\u5F55\u72B6\u6001\u2026");
          let ok = false;
          try {
            ok = await deps.refreshSession();
          } catch {
            ok = false;
          }
          if (ok) continue;
          throw new GatewayError(
            "session_expired",
            "Steam \u767B\u5F55\u4F1A\u8BDD\u5DF2\u8FC7\u671F\uFF0C\u81EA\u52A8\u5237\u65B0\u5931\u8D25\uFF0C\u8BF7\u91CD\u65B0\u767B\u5F55 Steam \u5546\u5E97\u540E\u518D\u8BD5",
            error.diagnostics
          );
        }
        if (error instanceof GatewayError && error.code === "network" && !networkRetried) {
          networkRetried = true;
          deps.onProgress?.("\u7F51\u7EDC\u8FDE\u63A5\u5931\u8D25\uFF0C\u6B63\u5728\u91CD\u8BD5\u2026");
          if (retryDelayMs > 0) await defaultSleep(retryDelayMs);
          else await Promise.resolve();
          continue;
        }
        throw error;
      }
    }
  }
  function describeGatewayError(error) {
    if (error instanceof GatewayError) {
      switch (error.code) {
        case "network":
          return { code: error.code, message: "\u65E0\u6CD5\u8FDE\u63A5 Steam \u5546\u5E97\uFF08\u7F51\u7EDC\u4E0D\u53EF\u8FBE\u3001\u8D85\u65F6\u6216\u88AB\u963B\u65AD\uFF09\u3002\u8BF7\u68C0\u67E5\u7F51\u7EDC\u6216\u4EE3\u7406\u8BBE\u7F6E\u540E\u91CD\u8BD5\u3002" };
        case "session_expired":
          return { code: error.code, message: "Steam \u767B\u5F55\u4F1A\u8BDD\u65E0\u6548\u6216\u5DF2\u8FC7\u671F\uFF0C\u8BF7\u5728\u767B\u5F55\u7A97\u53E3\u91CD\u65B0\u767B\u5F55\u540E\u518D\u8BD5\u3002" };
        case "no_family_group":
          return { code: error.code, message: "\u5F53\u524D\u8D26\u53F7\u6CA1\u6709 Steam \u5BB6\u5EAD\uFF0C\u6216\u672A\u88AB\u8BC6\u522B\u4E3A\u5BB6\u5EAD\u6210\u5458\u3002" };
        case "empty_library":
          return { code: error.code, message: "Steam \u5BB6\u5EAD\u63A5\u53E3\u5DF2\u54CD\u5E94\uFF0C\u4F46\u6CA1\u6709\u8FD4\u56DE\u5171\u4EAB\u6E38\u620F\u3002\u8BF7\u7A0D\u540E\u91CD\u8BD5\uFF0C\u6216\u5728 Steam \u5BA2\u6237\u7AEF\u786E\u8BA4\u5BB6\u5EAD\u72B6\u6001\u3002" };
        case "parse":
          return { code: error.code, message: `\u89E3\u6790 Steam \u8FD4\u56DE\u6570\u636E\u5931\u8D25\uFF1A${error.message}` };
        default:
          return { code: error.code, message: "Steam \u7F51\u5173\u8FD4\u56DE\u4E86\u65E0\u6CD5\u8BC6\u522B\u7684\u6570\u636E\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002" };
      }
    }
    const message = error instanceof Error ? error.message : String(error);
    return { code: "unknown", message: `\u540C\u6B65\u5931\u8D25\uFF1A${message}` };
  }

  // src/core/snapshot.ts
  function hasCjk(text) {
    return !!text && /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/.test(text);
  }
  function previewCounts(apps, steamid) {
    let owned = 0;
    let familyOnly = 0;
    let ownerUnknown = 0;
    let familyPlayable = 0;
    let sharingExcluded = 0;
    for (const app of apps) {
      const isMine = app.owner_steamids.includes(steamid);
      if (isMine) owned++;
      else if (!app.owner_steamids.length && app.family_shared !== true) ownerUnknown++;
      else {
        familyOnly++;
        if (app.exclude_reason === 0) familyPlayable++;
        else sharingExcluded++;
      }
    }
    return { total: apps.length, owned, familyOnly, ownerUnknown, familyPlayable, sharingExcluded };
  }

  // src/page/browserHelpers.ts
  var STEAM_ID_RE = /^7656\d{13}$/;
  async function detectSteamIdOnPage(fetchImpl, doc = typeof document !== "undefined" ? document : {}, win = typeof window !== "undefined" ? window : {}) {
    const fromGlobal = win.g_steamID ? String(win.g_steamID).trim() : "";
    if (STEAM_ID_RE.test(fromGlobal)) return fromGlobal;
    const html = doc.documentElement?.innerHTML ?? "";
    const domPatterns = [
      /\/profiles\/(7656\d{13})/,
      /g_steamID\s*[=:]\s*["'](7656\d{13})["']/,
      /"steamid"\s*:\s*"?(7656\d{13})"?/,
      /data-steamid=["'](7656\d{13})["']/
    ];
    for (const pattern of domPatterns) {
      const m = html.match(pattern);
      if (m) return m[1];
    }
    try {
      const response = await fetchImpl("/account/", { credentials: "include", cache: "no-store" });
      if (response.ok) {
        const text = await response.text();
        const accountPatterns = [
          /g_steamID\s*=\s*["'](7656\d{13})["']/,
          /data-userinfo-steamid=["'](7656\d{13})["']/,
          /\/profiles\/(7656\d{13})/,
          /"(7656\d{13})"/,
          /\b(7656\d{13})\b/
        ];
        for (const pattern of accountPatterns) {
          const m = text.match(pattern);
          if (m) return m[1];
        }
      }
    } catch {
    }
    return null;
  }
  async function refreshSteamSession(fetchImpl) {
    try {
      const response = await fetchImpl("https://login.steampowered.com/jwt/ajaxrefresh", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" },
        body: ""
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  // src/page/exporterCore.ts
  var OVERLAY_ID = "steam-picker-export-overlay";
  var PANEL_ID = "steam-picker-export-panel";
  function showPanel(title, lines, kind) {
    document.getElementById(OVERLAY_ID)?.remove();
    const overlay = document.createElement("div");
    overlay.id = OVERLAY_ID;
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:rgba(4,9,15,.55);display:flex;align-items:center;justify-content:center;font-family:"Microsoft YaHei UI","Segoe UI",sans-serif;';
    const panel = document.createElement("div");
    panel.id = PANEL_ID;
    const accent = kind === "success" ? "#2bd576" : kind === "error" ? "#ff6b6b" : "#66c0f4";
    panel.style.cssText = `width:min(520px,92vw);background:#101b26;color:#e6edf5;border:1px solid ${accent};border-radius:14px;padding:22px 24px;box-shadow:0 24px 80px rgba(0,0,0,.55);line-height:1.65;font-size:14px;`;
    const header = document.createElement("div");
    header.style.cssText = `font-size:17px;font-weight:700;color:${accent};margin-bottom:10px;`;
    header.textContent = title;
    panel.appendChild(header);
    for (const line of lines) {
      const p = document.createElement("div");
      p.style.cssText = "margin:4px 0;color:#c9d6e3;word-break:break-word;";
      p.textContent = line;
      panel.appendChild(p);
    }
    const hint = document.createElement("div");
    hint.style.cssText = "margin-top:14px;font-size:12px;color:#8aa0b5;";
    hint.textContent = "\u811A\u672C\u5411 Steam \u5546\u5E97\u67E5\u8BE2\u6E38\u620F\u5E93\uFF0C\u767B\u5F55\u8FC7\u671F\u65F6\u53EF\u80FD\u5411 Steam \u8BF7\u6C42\u7EED\u671F\u3002\u65E0\u9700\u5BC6\u7801\u6216\u9A8C\u8BC1\u7801\u3002JSON \u542B\u8D26\u53F7\u548C\u6E38\u620F\u4FE1\u606F\uFF0C\u8BF7\u52FF\u5206\u4EAB\u3002";
    panel.appendChild(hint);
    const btn = document.createElement("button");
    btn.textContent = kind === "info" ? "\u8BF7\u7A0D\u5019\u2026\u2026" : "\u5173\u95ED";
    btn.disabled = kind === "info";
    btn.style.cssText = `margin-top:16px;padding:8px 18px;border-radius:8px;border:none;background:${kind === "info" ? "#2a3a4a" : accent};color:${kind === "info" ? "#9fb3c8" : "#04121c"};font-weight:700;cursor:pointer;`;
    if (kind !== "info") btn.onclick = () => overlay.remove();
    panel.appendChild(btn);
    overlay.appendChild(panel);
    document.body.appendChild(overlay);
  }
  function downloadReport(report) {
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "steam_family_probe_report.json";
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 8e3);
  }
  async function runExporter() {
    if (location.hostname !== "store.steampowered.com") {
      alert("\u8BF7\u5148\u6253\u5F00\u5E76\u767B\u5F55 https://store.steampowered.com/ \uFF0C\u518D\u8FD0\u884C\u672C\u5BFC\u51FA\u811A\u672C\u3002");
      return null;
    }
    const fetchImpl = window.fetch.bind(window);
    try {
      showPanel("\u6B63\u5728\u5BFC\u51FA Steam \u6E38\u620F\u5E93\u2026\u2026", ["\u8BFB\u53D6 Steam \u5BB6\u5EAD\u4FE1\u606F\u4E0E\u5171\u4EAB\u6E38\u620F\u5217\u8868\u3002", "\u6570\u636E\u8F83\u591A\u65F6\u53EF\u80FD\u9700\u8981\u5341\u51E0\u79D2\uFF0C\u8BF7\u4E0D\u8981\u5173\u95ED\u9875\u9762\u3002"], "info");
      const steamId = await detectSteamIdOnPage(fetchImpl, document, window);
      if (!steamId) {
        showPanel(
          "\u6CA1\u6709\u8BC6\u522B\u5230\u5DF2\u767B\u5F55\u7684 Steam \u8D26\u53F7",
          [
            "\u8BF7\u786E\u8BA4\u5DF2\u7ECF\u5728\u8FD9\u4E2A\u6D4F\u89C8\u5668\u767B\u5F55 store.steampowered.com\u3002",
            "\u5982\u679C\u5DF2\u7ECF\u767B\u5F55\uFF0C\u8BF7\u5237\u65B0\u5546\u5E97\u9996\u9875\u540E\u91CD\u65B0\u70B9\u51FB\u5BFC\u51FA\u3002",
            "\u4ECD\u5931\u8D25\u65F6\uFF0C\u53EF\u5728 Steam \u5BA2\u6237\u7AEF\u590D\u5236\u81EA\u5DF1\u7684 SteamID64\uFF0C\u7A0D\u540E\u4F7F\u7528\u63A7\u5236\u53F0\u811A\u672C\u624B\u52A8\u8F93\u5165\u3002"
          ],
          "error"
        );
        return null;
      }
      let report;
      try {
        const result = await runFamilyExport({
          fetchImpl,
          steamId,
          baseUrl: location.origin,
          refreshSession: () => refreshSteamSession(fetchImpl)
        });
        report = result.report;
      } catch (gwErr) {
        const described = describeGatewayError(gwErr);
        if (described.code !== "no_family_group") throw gwErr;
        const dynRes = await fetchImpl(`${location.origin}/dynamicstore/userdata/?t=${Date.now()}`, {
          method: "GET",
          credentials: "include",
          headers: { Accept: "application/json, text/plain, */*" }
        });
        if (!dynRes.ok) throw gwErr;
        const dynJson = await dynRes.json();
        const appids = Array.isArray(dynJson?.rgOwnedApps) ? [...new Set(dynJson.rgOwnedApps.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))] : [];
        if (appids.length === 0) throw gwErr;
        report = {
          export_kind: "store_dynamicstore",
          generated_at: (/* @__PURE__ */ new Date()).toISOString(),
          steamid: steamId,
          family_groupid: "",
          family_name: "",
          members: [{ steamid: steamId, role: 1, time_joined: 0 }],
          apps: appids.map((appid) => ({
            appid,
            name: `App ${appid}`,
            sort_as: "",
            owner_steamids: [steamId],
            owned_by_me: true,
            exclude_reason: 0,
            rt_time_acquired: 0,
            rt_last_played: 0,
            rt_playtime_raw: 0,
            app_type: 1
          }))
        };
      }
      downloadReport(report);
      const { total, owned, familyOnly, familyPlayable, ownerUnknown } = previewCounts(report.apps, steamId);
      const zh = report.apps.filter((a) => hasCjk(a.name)).length;
      console.log("[Steam\u62BD\u9009\u5668] \u5BFC\u51FA\u5B8C\u6210\uFF1A", { total, owned, familyOnly, familyPlayable, ownerUnknown, zh });
      showPanel(
        "\u5BFC\u51FA\u5B8C\u6210",
        [
          `\u5171 ${total} \u6B3E\u6E38\u620F\uFF1A\u81EA\u5DF1\u62E5\u6709 ${owned} \u6B3E\uFF0C\u5BB6\u5EAD\u5171\u4EAB ${familyOnly} \u6B3E\uFF08\u5176\u4E2D\u53EF\u73A9 ${familyPlayable} \u6B3E\uFF09\u3002`,
          ...ownerUnknown ? [`\u53E6\u6709 ${ownerUnknown} \u6B3E\u5F52\u5C5E\u672A\u77E5\uFF0C\u5DF2\u8BA1\u5165\u603B\u6570\u3002`] : [],
          "\u5DF2\u4E0B\u8F7D steam_family_probe_report.json\u3002",
          "\u8BF7\u56DE\u5230 Steam \u6E38\u620F\u62BD\u9009\u5668\uFF0C\u5728\u300C\u540C\u6B65\u4E0E\u8BBE\u7F6E \u2192 \u6E38\u620F\u5E93\u6587\u4EF6\u5BFC\u5165\u300D\u4E2D\u5BFC\u5165\u8BE5\u6587\u4EF6\u3002",
          "\u6587\u4EF6\u53EF\u80FD\u542B\u5BB6\u5EAD\u6210\u5458\u7684 SteamID\uFF0C\u8BF7\u52FF\u4F5C\u4E3A\u8BCA\u65AD\u62A5\u544A\u53D1\u9001\u3002"
        ],
        "success"
      );
      return report;
    } catch (error) {
      const described = describeGatewayError(error);
      showPanel("\u5BFC\u51FA\u5931\u8D25", [described.message, "\u4E5F\u53EF\u4EE5\u5C1D\u8BD5\u91CD\u65B0\u767B\u5F55 Steam \u5546\u5E97\u3001\u5173\u95ED\u4EE3\u7406\u6216\u7A0D\u540E\u518D\u8BD5\u3002"], "error");
      return null;
    }
  }

  // src/page/familyUserscript.ts
  var BUTTON_ID = "steam-picker-export-button";
  function addButton() {
    if (location.hostname !== "store.steampowered.com") return;
    if (document.getElementById(BUTTON_ID)) return;
    const button = document.createElement("button");
    button.id = BUTTON_ID;
    button.type = "button";
    button.textContent = "\u5BFC\u51FA Steam \u6E38\u620F\u5E93";
    button.title = "\u4F7F\u7528\u5F53\u524D\u767B\u5F55\u72B6\u6001\u67E5\u8BE2\u6E38\u620F\u5E93\u3002\u4E0B\u8F7D\u7684 JSON \u542B\u8D26\u53F7\u548C\u6E38\u620F\u4FE1\u606F\uFF0C\u8BF7\u52FF\u5206\u4EAB\u3002";
    button.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483646;padding:11px 18px;border-radius:999px;border:1px solid rgba(102,192,244,.7);background:linear-gradient(135deg,#0f2538,#143b5a);color:#cfeeff;font:600 14px "Microsoft YaHei UI","Segoe UI",sans-serif;cursor:pointer;box-shadow:0 8px 28px rgba(0,0,0,.45);';
    button.addEventListener("click", () => {
      void runExporter();
    });
    document.body.appendChild(button);
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", addButton);
  } else {
    addButton();
  }
})();
