/**
 * CookieCloud是一个和自架服务器同步Cookie的小工具，可以将浏览器的Cookie及Local storage同步到手机和云端，它内置端对端加密。
 * homepage: https://github.com/easychen/CookieCloud
 *
 * 我们可以利用它的API来作为一个简单的备份服务器。
 * 需要配置：
 *   - url: CookieCloud 服务器地址
 *   - uuid: 你在该 CookieCloud 的身份识别信息，注意，插件仅同步已添加站点的cookies，所以尽量和该 CookieCloud 上使用的其他 uuid 不同
 *   - password: CookieCloud 下用于加解密的密码，
 * 注意：
 *  1. CookieCloud 不支持历史记录，所以 list 方法只返回当前的情况
 *  2. CookieCloud 不支持删除记录，当调用 delete 时，我们会更新服务器数据为 { cookie_data: {} }
 *  3. 我们不向 CookieCloud 提供 local_storage_data，实际上 我们提交的数据格式为 { cookie_data, ptd_data, metadata }
 *     这样可以 在为其他需要 CookieCloud 支持的环境提供直接支持的同时，存储插件独有的数据
 *  4. 使用公用 CookieCloud 可能存在数据丢失、泄露的风险，同时 CookieCloud Server 也有备份文件大小的限制
 */

import axios, { AxiosRequestConfig } from "axios";
import AbstractBackupServer from "../AbstractBackupServer.ts";
import {
  base64ToBytes,
  bytesToBase64,
  hmacSha256Hex,
  md5Hex,
  opensslEvpDecrypt,
  opensslEvpEncrypt,
  pbkdf2Sha256,
  randomBytes,
} from "../crypto.ts";
import { getBackupRequestTimeout, macMatches, validateBackupPayload } from "../utils";
import { logMessage } from "@ptd/site/utils/adapter.ts";
import type {
  IBackupConfig,
  IBackupData,
  IBackupFileInfo,
  IBackupFileListOption,
  IBackupFileManifest,
  IBackupMetadata,
} from "../type.ts";

interface CookieCloudConfig extends IBackupConfig {
  config: {
    address: string;
    uuid: string;
    password: string;
    headers: string;
  };
}

export const serverConfig: CookieCloudConfig = {
  name: "CookieCloud",
  type: "CookieCloud",
  config: { address: "https://cookiecloud.example.com/", uuid: "", password: "", headers: "" },
};

export const serverMetaData: IBackupMetadata<CookieCloudConfig> = {
  description:
    "CookieCloud是一个和自架服务器同步Cookie的小工具，可以将浏览器的Cookie同步到手机和云端，它内置端对端加密。",
  requiredField: [
    { name: "地址", key: "address", type: "string" },
    {
      name: "UUID",
      key: "uuid",
      type: "string",
      description: "CookieCloud 的身份识别信息，建议不与其他已使用的UUID相同",
    },
    {
      name: "密码",
      key: "password",
      type: "string",
      description: "CookieCloud 后端强制加密，且不使用全局加密的密钥",
      secret: true,
    },
    {
      name: "Headers",
      key: "headers",
      type: "strings",
      secret: true,
      description: "CookieCloud 的鉴权 Headers，如果没有，请留空。如果有，则一行一个，格式为 key: value",
    },
  ],
};

interface ICookieCloudManifest extends IBackupFileManifest {
  encryption: true;
  fileName: string;
  path: string;
  time: number;
  size: "N/A";
}

interface ICookieCloudFile {
  cookie_data: Record<string, chrome.cookies.Cookie[]>;
  local_storage_data: {};
  ptd_data: Omit<IBackupData, "manifest" | "cookies">;
  manifest: ICookieCloudManifest;
  integrity?: string;
  integritySalt?: string;
}

/** integrity 的 HMAC 密钥：PBKDF2-SHA256(`${uuid}-${password}`, Base64(salt), 100k) → 32 字节 */
function cookieCloudIntegrityKey(password: string, salt: string): Uint8Array {
  return pbkdf2Sha256(password, base64ToBytes(salt), 100_000, 32);
}

/** CookieCloud 协议的 AES 口令：MD5(`${uuid}-${password}`).hex 的前 16 个字符（OpenSSL Salted__ 格式的口令） */
function cookieCloudPassphrase(uuid: string, password: string): string {
  return md5Hex(`${uuid}-${password}`).substring(0, 16);
}

export default class CookieCloud extends AbstractBackupServer<CookieCloudConfig> {
  protected version = "0.0.1";

  /**
   * CookieCloud 只有一个数据对象（path 无意义），且每次 getFile 都要下载整份密文并做 AES 解密，
   * 而 list() 只需要 manifest 的几个字段。这里做进程内短 TTL 缓存，让 list() 与随后的恢复
   * （或同一次会话里的重复读取）复用同一次下载+解密结果。
   */
  private static fileCache = new Map<string, { createAt: number; promise: Promise<IBackupData> }>();
  private static readonly FILE_CACHE_TTL = 30e3;
  private static readonly FILE_CACHE_MAX_SIZE = 4;

  override get encryptionKey() {
    return this.userConfig.password!;
  }

  /**
   * 复检 P2（E）：uuid 会进入 URL 路径（`/get/<uuid>`）和加密口令，必须先归一化：
   * - 去空白、拒绝空值/控制字符（旧实现会把空值拼成 `/get/`，服务端返回的是「根路径」页面，
   *   axios 随即报 JSON 解析错误，用户完全看不出是 uuid 没填）；
   * - 路径拼接处统一 `encodeURIComponent`，避免 uuid 含 `/`、`?`、`#` 等字符时请求打到别的路由。
   */
  private getNormalizedUuid(): string {
    const raw = typeof this.userConfig.uuid === "string" ? this.userConfig.uuid.trim() : "";
    if (!raw) {
      throw new Error("CookieCloud uuid 未配置");
    }
    if (/[\u0000-\u001f\u007f]/.test(raw)) {
      throw new Error("CookieCloud uuid 含有非法控制字符");
    }
    return raw;
  }

  private get fileCacheKey(): string {
    return [this.userConfig.address, this.userConfig.uuid, this.userConfig.password].join("|");
  }

  private async request<T>(url: string, config: AxiosRequestConfig = {}) {
    const headers = new axios.AxiosHeaders(config.headers as ConstructorParameters<typeof axios.AxiosHeaders>[0]);
    headers.set("Content-Type", "application/json");

    if (this.userConfig.headers?.trim().length > 0) {
      for (const line of this.userConfig.headers.split(/\r?\n/)) {
        const separator = line.indexOf(":");
        if (separator <= 0) continue;
        const name = line.slice(0, separator).trim();
        const value = line.slice(separator + 1).trim();
        if (name && !/[\r\n]/.test(value)) {
          headers.set(name, value);
        }
      }
    }

    return axios.request<T>({
      baseURL: this.userConfig.address,
      url,
      timeout: getBackupRequestTimeout(this.userConfig),
      ...config,
      headers,
    });
  }

  public async ping(): Promise<boolean> {
    try {
      const pingResp = await this.request<string>("", { responseType: "text" });
      return pingResp.data?.includes("Hello World!API ROOT =") || false;
    } catch (e) {
      // SERVERSSOCIAL-3：与 addFile 对齐，失败必须记录原因。旧实现只 console.warn，
      // 自动备份日志里只剩「returned false」，无法区分地址填错、服务不可达还是鉴权失败。
      this.logBackupFailure("ping", e);
    }
    return false;
  }

  public async addFile(fileName: string, file: IBackupData): Promise<boolean> {
    // 不就地修改传入的 file：缓存命中时 getFile() 会返回同一个对象引用，而上传失败并不会清空缓存，
    // 旧实现 `delete file.cookies` / `delete file.manifest` 会让之后的读取（以及别处对同一对象的复用）
    // 永远丢掉 cookies 与 manifest。这里改为解构出需要的部分，重新构造上传数据。
    const { cookies, manifest: fileManifest, ...ptdData } = file;

    const manifest = {
      ...(fileManifest ?? {}),
      encryption: true,
      fileName,
      path: "",
      size: "N/A",
      // C2-B-7：manifest 必须带 time，否则删除后 list() 会展示一条 time=undefined 的幽灵条目
      time: new Date().getTime(),
      files: {}, // 这里我们制空，减少上传体积
    } as ICookieCloudManifest;

    const fileData: ICookieCloudFile = {
      cookie_data: cookies ?? {},
      local_storage_data: {}, // 我们不支持 local_storage_data
      ptd_data: ptdData, // 其他的数据直接放在 ptd_data 里
      manifest,
    };

    // 按照 CookieCloud 的流程对数据进行加密（uuid 归一化：防空白/非法字符进入口令与请求体）
    let uuid: string;
    try {
      uuid = this.getNormalizedUuid();
    } catch (e) {
      // addFile 的契约是 Promise<boolean>：配置非法也要用返回值表达失败（并留原因）
      this.logBackupFailure("addFile", e);
      return false;
    }
    const theKey = cookieCloudPassphrase(uuid, this.userConfig.password);
    fileData.integritySalt = bytesToBase64(randomBytes(16));
    fileData.integrity = hmacSha256Hex(
      JSON.stringify({
        cookie_data: fileData.cookie_data,
        local_storage_data: fileData.local_storage_data,
        ptd_data: fileData.ptd_data,
        manifest: fileData.manifest,
      }),
      cookieCloudIntegrityKey(`${uuid}-${this.userConfig.password}`, fileData.integritySalt),
    );
    // CookieCloud 协议：OpenSSL `Salted__` + EVP_BytesToKey(MD5) + AES-256-CBC，Base64 输出
    const encryptedFileData = opensslEvpEncrypt(JSON.stringify(fileData), theKey);

    try {
      const updateResp = await this.request<{ action: "done" | "error" }>("/update", {
        method: "POST",
        data: { uuid, encrypted: encryptedFileData },
      });
      if (updateResp.data.action === "done") {
        // 服务器数据已变化，作废本地短 TTL 缓存
        CookieCloud.fileCache.delete(this.fileCacheKey);
        return true;
      }
      // 复检 P2（次要合集）：服务端返回非 done 时旧实现静默 return false，无处排查
      logMessage("[CookieCloud] 上传备份数据失败", { uuid, action: updateResp.data?.action ?? "unknown" });
    } catch (e) {
      // P1-5：写入失败由返回值 false 表达，但必须记录原因（服务器不可达、uuid/password 错误、
      // 加密数据超过服务端体积限制等），否则用户只能看到「备份失败」而无法定位。
      logMessage("[CookieCloud] 上传备份数据失败", {
        uuid: this.userConfig.uuid,
        error: e instanceof Error ? e.message : String(e),
      });
    }

    return false;
  }

  public async deleteFile(_path: string): Promise<boolean> {
    // C2-B-7：CookieCloud 不支持历史删除，语义是「把远端数据清空」。旧实现 `addFile("", { cookie: {} })`
    // 会写入一个多余的 `cookie` 字段，并在历史列表里留下 fileName 为空、time 缺失的幽灵条目。
    // 这里用一个空的合法备份对象覆盖：cookie_data 置空、ptd_data 为空、manifest 自带 time。
    return await this.addFile("", { cookies: {} });
  }

  public async getFile(_path: string): Promise<IBackupData> {
    const cacheKey = this.fileCacheKey;
    const cached = CookieCloud.fileCache.get(cacheKey);
    if (cached && Date.now() - cached.createAt < CookieCloud.FILE_CACHE_TTL) {
      return await cached.promise;
    }

    const promise = this.fetchFile();

    CookieCloud.fileCache.set(cacheKey, { createAt: Date.now(), promise });
    if (CookieCloud.fileCache.size > CookieCloud.FILE_CACHE_MAX_SIZE) {
      const oldestKey = CookieCloud.fileCache.keys().next().value;
      if (oldestKey !== undefined && oldestKey !== cacheKey) {
        CookieCloud.fileCache.delete(oldestKey);
      }
    }

    try {
      return await promise;
    } catch (e) {
      // 失败不缓存，下一次调用重新下载
      if (CookieCloud.fileCache.get(cacheKey)?.promise === promise) {
        CookieCloud.fileCache.delete(cacheKey);
      }
      throw e;
    }
  }

  private async fetchFile(): Promise<IBackupData> {
    const uuid = this.getNormalizedUuid();
    const fileResp = await this.request<{ encrypted: string }>(`/get/${encodeURIComponent(uuid)}`);
    if (fileResp.data?.encrypted) {
      const theKey = cookieCloudPassphrase(uuid, this.userConfig.password);
      // 密码错误时与旧实现一致：通常抛 `Malformed UTF-8 data`，或得到空串/垃圾串后由下面的 JSON.parse 抛错
      const decrypted = opensslEvpDecrypt(fileResp.data.encrypted, theKey);
      const parsed = JSON.parse(decrypted, (key, value) =>
        key === "__proto__" ? undefined : value,
      ) as ICookieCloudFile;

      if (parsed.integrity) {
        if (typeof parsed.integritySalt !== "string") {
          throw new Error("CookieCloud backup integrity salt is missing");
        }
        const expectedIntegrity = hmacSha256Hex(
          JSON.stringify({
            cookie_data: parsed.cookie_data,
            local_storage_data: parsed.local_storage_data,
            ptd_data: parsed.ptd_data,
            manifest: parsed.manifest,
          }),
          cookieCloudIntegrityKey(`${uuid}-${this.userConfig.password}`, parsed.integritySalt),
        );
        // 复检 P2（E）：MAC 比较必须常量时间（复用 utils 的 macMatches），不能用 `!==`。
        if (!macMatches(expectedIntegrity, parsed.integrity)) {
          throw new Error("CookieCloud backup integrity check failed");
        }
      }

      if (!parsed.ptd_data || typeof parsed.ptd_data !== "object" || Array.isArray(parsed.ptd_data)) {
        throw new Error("Invalid CookieCloud backup payload");
      }
      for (const [key, value] of Object.entries(parsed.ptd_data)) {
        const problem = validateBackupPayload(key, value);
        if (problem) {
          throw new Error(`Invalid CookieCloud backup field ${key}: ${problem}`);
        }
      }
      const retFile = parsed.ptd_data as IBackupData;
      retFile.cookies = parsed.cookie_data;

      // 重新构建 manifest.files
      const fileMap: Record<string, any> = {};
      for (const [key, value] of Object.entries(retFile)) {
        if (typeof value === "object") {
          fileMap[key] = true;
        }
      }

      retFile.manifest = parsed.manifest as ICookieCloudManifest;
      retFile.manifest.files = fileMap;

      // 尝试从响应头中解出 CookieCloud 的备份大小
      retFile.manifest.size = parseInt(<string>fileResp.headers?.["content-length"] ?? "0") || "N/A";

      return retFile;
    }

    throw new Error("No data found");
  }

  public async list(_options: IBackupFileListOption = {}): Promise<IBackupFileInfo[]> {
    const list = [] as IBackupFileInfo[];

    // list() 与恢复流程共用同一份 getFile 结果（短 TTL），避免为读 manifest 再全量下载+解密一次
    const file = await this.getFile("");
    // C2-B-7：删除（清空远端数据）后 manifest.fileName 为空，不应作为「一条备份历史」展示
    if (file.manifest && file.manifest.fileName) {
      list.push({
        filename: file.manifest.fileName,
        path: "",
        time: file.manifest.time ?? 0,
        size: file.manifest.size ?? "N/A",
      });
    }

    return list;
  }
}
