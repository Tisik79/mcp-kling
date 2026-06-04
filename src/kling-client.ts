import axios, { AxiosInstance } from 'axios';
import * as jose from 'jose';
import { promises as fs } from 'fs';
import { createWriteStream } from 'fs';
import path from 'path';
import { homedir } from 'os';
import { uploadFromUrl } from './file-uploader.js';

// Known Kling model names (hyphenated, per official api-singapore.klingai.com).
// model_name is intentionally a free-form string so NEW models work without code changes.
// Video: kling-v1, kling-v1-5, kling-v1-6, kling-v2-master, kling-v2-1, kling-v2-1-master,
//        kling-v2-5, kling-v2-5-turbo-pro, kling-v2-6, kling-v3
// Image: kling-v1, kling-v1-5, kling-v2, kolors (legacy), kling-image-o1, kling-image-o3
export type KlingModel = string;

export interface CameraControlConfig {
  horizontal?: number; vertical?: number; pan?: number;
  tilt?: number; roll?: number; zoom?: number;
}
export interface CameraControl {
  type?: 'simple' | 'down_back' | 'forward_up' | 'right_turn_forward' | 'left_turn_forward';
  config?: CameraControlConfig;
}

export type VideoTaskType =
  | 'text2video' | 'image2video' | 'multi-image2video'
  | 'video-extend' | 'lip-sync' | 'effects';

export interface VideoGenerationRequest {
  prompt: string;
  negative_prompt?: string;
  model_name?: KlingModel;
  aspect_ratio?: '16:9' | '9:16' | '1:1';
  duration?: '5' | '10';
  mode?: 'std' | 'pro' | 'standard' | 'professional';
  cfg_scale?: number;
  image_url?: string;        // start frame (image2video)
  image_tail_url?: string;   // end frame (image2video, official field: image_tail)
  ref_image_url?: string;
  ref_image_weight?: number;
  camera_control?: CameraControl;
  sound?: 'on' | 'off';      // v2.6 native audio (image2video/text2video)
  enable_audio?: boolean;    // alias used by some models
  callback_url?: string;
  external_task_id?: string;
}

export interface MultiImageToVideoRequest {
  prompt: string;
  image_list: string[];      // 1-4 image URLs / local paths
  negative_prompt?: string;
  model_name?: KlingModel;   // default kling-v1-6 (only model supporting Elements)
  aspect_ratio?: '16:9' | '9:16' | '1:1';
  duration?: '5' | '10';
  mode?: 'std' | 'pro' | 'standard' | 'professional';
  callback_url?: string;
  external_task_id?: string;
}

export interface TaskStatus {
  task_id: string;
  task_status: 'submitted' | 'processing' | 'succeed' | 'failed';
  task_status_msg?: string;
  created_at?: number;
  updated_at?: number;
  task_result?: {
    videos?: Array<{ id: string; url: string; duration: string; aspect_ratio?: string }>;
    images?: Array<{ index?: number; url: string; width?: number; height?: number }>;
  };
}

export interface VideoExtensionRequest {
  task_id: string;
  prompt: string;
  model_name?: KlingModel;
  duration?: '5';
  mode?: 'std' | 'pro' | 'standard' | 'professional';
}

export interface LipsyncRequest {
  video_url: string;
  audio_url?: string;
  tts_text?: string;
  tts_voice?: string;
  tts_speed?: number;
  voice_language?: 'zh' | 'en';
  model_name?: KlingModel;
}

export interface VideoEffectsRequest {
  image_urls: string[];
  effect_scene: 'hug' | 'kiss' | 'heart_gesture' | 'squish' | 'expansion' | 'fuzzyfuzzy' | 'bloombloom' | 'dizzydizzy';
  duration?: '5' | '10';
  model_name?: KlingModel;
}

export interface ImageGenerationRequest {
  prompt: string;
  negative_prompt?: string;
  model_name?: KlingModel;
  aspect_ratio?: '16:9' | '9:16' | '1:1' | '4:3' | '3:4' | '2:3' | '3:2';
  num_images?: number;
  image?: string;            // single reference image
  image_list?: string[];     // multi-reference (O1/O3, up to 10)
  image_reference?: 'subject' | 'face';
  ref_image_url?: string;    // legacy alias
  ref_image_weight?: number;
  image_fidelity?: number;
}

export interface VirtualTryOnRequest {
  person_image_url: string;
  cloth_image_urls: string[];
  model_name?: KlingModel;
}

export interface ResourcePackage {
  resource_id: string; name: string; amount: number; expire_at: string; created_at: string;
}
export interface AccountBalance {
  total_balance: number; resource_packages: ResourcePackage[];
}
export interface TaskListParams {
  page?: number; page_size?: number;
  status?: 'submitted' | 'processing' | 'succeed' | 'failed';
  start_time?: string; end_time?: string;
}

// Normalise mode aliases to the API enum (std/pro)
function normMode(m?: string): 'std' | 'pro' | undefined {
  if (!m) return undefined;
  if (m === 'standard' || m === 'std') return 'std';
  if (m === 'professional' || m === 'pro') return 'pro';
  return m as any;
}

export default class KlingClient {
  private accessKey: string;
  private secretKey: string;
  private axiosInstance: AxiosInstance;

  constructor(accessKey: string, secretKey: string, baseURL?: string) {
    this.accessKey = accessKey;
    this.secretKey = secretKey;
    this.axiosInstance = axios.create({
      baseURL: baseURL || process.env.KLING_API_BASE_URL || 'https://api-singapore.klingai.com',
      timeout: 60000,
      headers: { 'Content-Type': 'application/json' }
    });
    this.axiosInstance.interceptors.request.use(async (config) => {
      const jwt = await this.generateJWT();
      config.headers['Authorization'] = `Bearer ${jwt}`;
      return config;
    });
  }

  private async generateJWT(): Promise<string> {
    const secret = new TextEncoder().encode(this.secretKey);
    return await new jose.SignJWT({
      iss: this.accessKey,
      exp: Math.floor(Date.now() / 1000) + 30 * 60,
      nbf: Math.floor(Date.now() / 1000) - 5,
    })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .sign(secret);
  }

  private async processImageUrl(url: string | undefined): Promise<string | undefined> {
    if (!url) return undefined;
    if (url.startsWith('file://') || !url.startsWith('http')) {
      const uploadedUrl = await uploadFromUrl(url);
      return uploadedUrl;
    }
    return url;
  }

  private err(error: unknown): never {
    if (axios.isAxiosError(error)) {
      const data = error.response?.data;
      const msg = data?.message || error.message;
      const code = data?.code !== undefined ? ` (code ${data.code})` : '';
      throw new Error(`Kling API error${code}: ${msg}`);
    }
    throw error as Error;
  }

  async generateVideo(request: VideoGenerationRequest): Promise<{ task_id: string }> {
    const ref_image_url = await this.processImageUrl(request.ref_image_url);
    const body: any = {
      prompt: request.prompt,
      negative_prompt: request.negative_prompt || '',
      cfg_scale: request.cfg_scale ?? 0.5,
      aspect_ratio: request.aspect_ratio || '16:9',
      duration: request.duration || '5',
      model_name: request.model_name || 'kling-v2-master',
      ...(normMode(request.mode) && { mode: normMode(request.mode) }),
      ...(ref_image_url && { ref_image_url }),
      ...(request.ref_image_weight && { ref_image_weight: request.ref_image_weight }),
      ...(request.camera_control && { camera_control: request.camera_control }),
      ...(request.sound && { sound: request.sound }),
      ...(request.enable_audio !== undefined && { enable_audio: request.enable_audio }),
      ...(request.callback_url && { callback_url: request.callback_url }),
      ...(request.external_task_id && { external_task_id: request.external_task_id }),
    };
    try {
      const response = await this.axiosInstance.post('/v1/videos/text2video', body);
      return response.data.data;
    } catch (e) { this.err(e); }
  }

  async generateImageToVideo(request: VideoGenerationRequest): Promise<{ task_id: string }> {
    if (!request.image_url) throw new Error('image_url is required for image-to-video generation');
    const image = await this.processImageUrl(request.image_url);
    const image_tail = await this.processImageUrl(request.image_tail_url);
    const body: any = {
      image,
      prompt: request.prompt,
      negative_prompt: request.negative_prompt || '',
      cfg_scale: request.cfg_scale ?? 0.5,
      duration: request.duration || '5',
      model_name: request.model_name || 'kling-v2-master',
      ...(normMode(request.mode) && { mode: normMode(request.mode) }),
      ...(image_tail && { image_tail }),
      ...(request.camera_control && { camera_control: request.camera_control }),
      ...(request.sound && { sound: request.sound }),
      ...(request.enable_audio !== undefined && { enable_audio: request.enable_audio }),
      ...(request.callback_url && { callback_url: request.callback_url }),
      ...(request.external_task_id && { external_task_id: request.external_task_id }),
    };
    try {
      const response = await this.axiosInstance.post('/v1/videos/image2video', body);
      return response.data.data;
    } catch (e) { this.err(e); }
  }

  async generateMultiImageToVideo(request: MultiImageToVideoRequest): Promise<{ task_id: string }> {
    if (!request.image_list || request.image_list.length === 0)
      throw new Error('image_list requires at least 1 image');
    if (request.image_list.length > 4)
      throw new Error('Multi-image to video supports a maximum of 4 reference images');
    const processed = await Promise.all(request.image_list.map(u => this.processImageUrl(u)));
    const body: any = {
      model_name: request.model_name || 'kling-v1-6',
      image_list: processed.filter(Boolean).map(url => ({ image: url })),
      prompt: request.prompt,
      negative_prompt: request.negative_prompt || '',
      aspect_ratio: request.aspect_ratio || '16:9',
      duration: request.duration || '5',
      ...(normMode(request.mode) && { mode: normMode(request.mode) }),
      ...(request.callback_url && { callback_url: request.callback_url }),
      ...(request.external_task_id && { external_task_id: request.external_task_id }),
    };
    try {
      const response = await this.axiosInstance.post('/v1/videos/multi-image2video', body);
      return response.data.data;
    } catch (e) { this.err(e); }
  }

  // Query a video task by its type so the correct endpoint is hit.
  async getTaskStatus(taskId: string, taskType: VideoTaskType = 'text2video'): Promise<TaskStatus> {
    const endpoint = taskType === 'video-extend'
      ? '/v1/videos/video-extend'
      : `/v1/videos/${taskType}`;
    try {
      const response = await this.axiosInstance.get(`${endpoint}/${taskId}`);
      return response.data.data;
    } catch (e) { this.err(e); }
  }

  // Try each video endpoint until one returns the task (when type is unknown).
  async findTaskStatus(taskId: string): Promise<{ type: VideoTaskType; status: TaskStatus }> {
    const types: VideoTaskType[] = ['text2video', 'image2video', 'multi-image2video', 'video-extend', 'lip-sync', 'effects'];
    let lastErr: unknown;
    for (const type of types) {
      try {
        const status = await this.getTaskStatus(taskId, type);
        if (status && status.task_id) return { type, status };
      } catch (e) { lastErr = e; }
    }
    this.err(lastErr);
  }

  async extendVideo(request: VideoExtensionRequest): Promise<{ task_id: string }> {
    const body: any = {
      task_id: request.task_id,
      prompt: request.prompt,
      duration: request.duration || '5',
      model_name: request.model_name || 'kling-v2-master',
      ...(normMode(request.mode) && { mode: normMode(request.mode) }),
    };
    try {
      const response = await this.axiosInstance.post('/v1/videos/video-extend', body);
      return response.data.data;
    } catch (e) { this.err(e); }
  }

  async createLipsync(request: LipsyncRequest): Promise<{ task_id: string }> {
    const video_url = await this.processImageUrl(request.video_url);
    const input: any = { video_url: video_url! };
    if (request.audio_url) {
      input.mode = 'audio2video';
      input.audio_type = 'url';
      input.audio_url = request.audio_url;
    } else if (request.tts_text) {
      input.mode = 'text2video';
      input.text = request.tts_text;
      input.voice_id = request.tts_voice || 'male-magnetic';
      input.voice_language = request.voice_language || 'en';
      input.voice_speed = request.tts_speed || 1.0;
    } else {
      throw new Error('Either audio_url or tts_text must be provided');
    }
    try {
      const response = await this.axiosInstance.post('/v1/videos/lip-sync', { input });
      return response.data.data;
    } catch (e) { this.err(e); }
  }

  async applyVideoEffect(request: VideoEffectsRequest): Promise<{ task_id: string }> {
    const dual = ['hug', 'kiss', 'heart_gesture'];
    const single = ['squish', 'expansion', 'fuzzyfuzzy', 'bloombloom', 'dizzydizzy'];
    if (dual.includes(request.effect_scene) && request.image_urls.length !== 2)
      throw new Error(`Effect "${request.effect_scene}" requires exactly 2 images`);
    if (single.includes(request.effect_scene) && request.image_urls.length !== 1)
      throw new Error(`Effect "${request.effect_scene}" requires exactly 1 image`);
    const urls = await Promise.all(request.image_urls.map(u => this.processImageUrl(u)));
    const body: any = {
      input: {
        image_urls: urls.filter(Boolean),
        effect_scene: request.effect_scene,
        duration: request.duration || '5',
        model_name: request.model_name || 'kling-v1-6',
      }
    };
    try {
      const response = await this.axiosInstance.post('/v1/videos/effects', body);
      return response.data.data;
    } catch (e) { this.err(e); }
  }

  async generateImage(request: ImageGenerationRequest): Promise<{ task_id: string }> {
    const single = await this.processImageUrl(request.image || request.ref_image_url);
    let imageList: (string | undefined)[] | undefined;
    if (request.image_list && request.image_list.length) {
      if (request.image_list.length > 10)
        throw new Error('Multi-reference image generation supports a maximum of 10 reference images');
      imageList = await Promise.all(request.image_list.map(u => this.processImageUrl(u)));
    }
    const body: any = {
      model_name: request.model_name || 'kling-v1-5',
      prompt: request.prompt,
      negative_prompt: request.negative_prompt || '',
      aspect_ratio: request.aspect_ratio || '1:1',
      n: request.num_images || 1,
      ...(single && { image: single }),
      ...(imageList && { image_list: imageList.filter(Boolean) }),
      ...(request.image_reference && { image_reference: request.image_reference }),
      ...(request.image_fidelity !== undefined && { image_fidelity: request.image_fidelity }),
      ...(request.ref_image_weight && { ref_image_weight: request.ref_image_weight }),
    };
    try {
      const response = await this.axiosInstance.post('/v1/images/generation', body);
      return response.data.data;
    } catch (e) { this.err(e); }
  }

  async getImageTaskStatus(taskId: string): Promise<TaskStatus> {
    try {
      const response = await this.axiosInstance.get(`/v1/images/generation/${taskId}`);
      return response.data.data;
    } catch (e) { this.err(e); }
  }

  async virtualTryOn(request: VirtualTryOnRequest): Promise<{ task_id: string }> {
    if (request.cloth_image_urls.length === 0) throw new Error('At least one clothing image URL is required');
    if (request.cloth_image_urls.length > 5) throw new Error('Maximum 5 clothing items allowed per request');
    const person_image_url = await this.processImageUrl(request.person_image_url);
    const cloth = await Promise.all(request.cloth_image_urls.map(u => this.processImageUrl(u)));
    const body = {
      model_name: request.model_name || 'kolors-virtual-try-on-v1-5',
      person_image_url: person_image_url!,
      cloth_image_urls: cloth.filter(Boolean),
    };
    try {
      const response = await this.axiosInstance.post('/v1/virtual-try-on', body);
      return response.data.data;
    } catch (e) { this.err(e); }
  }

  async getResourcePackages(): Promise<ResourcePackage[]> {
    try {
      const response = await this.axiosInstance.get('/v1/account/costs');
      return response.data.data?.resource_pack_subscribe_infos || response.data.data?.resource_packages || [];
    } catch (e) { this.err(e); }
  }

  async getAccountBalance(): Promise<AccountBalance> {
    try {
      const response = await this.axiosInstance.get('/v1/account/costs');
      const d = response.data.data || {};
      const packages = d.resource_pack_subscribe_infos || d.resource_packages || [];
      const total = d.total_balance ?? packages.reduce((s: number, p: any) => s + (p.remaining_quantity ?? p.amount ?? 0), 0);
      return { total_balance: total, resource_packages: packages };
    } catch (e) { this.err(e); }
  }

  async listTasks(params?: TaskListParams, taskType: VideoTaskType = 'text2video'): Promise<any> {
    const queryParams = {
      pageNum: params?.page || 1,
      pageSize: params?.page_size || 30,
    };
    try {
      const response = await this.axiosInstance.get(`/v1/videos/${taskType}`, { params: queryParams });
      return response.data.data;
    } catch (e) { this.err(e); }
  }

  async downloadVideo(videoUrl: string, downloadPath?: string, prefix = 'kling-video', ext = 'mp4'): Promise<string> {
    const downloadDir = downloadPath || process.env.KLING_DOWNLOAD_PATH || path.join(homedir(), 'Desktop', 'kling-downloads');
    await fs.mkdir(downloadDir, { recursive: true });
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filepath = path.join(downloadDir, `${prefix}-${timestamp}.${ext}`);
    const response = await axios.get(videoUrl, { responseType: 'stream' });
    const writer = createWriteStream(filepath);
    response.data.pipe(writer);
    return new Promise((resolve, reject) => {
      writer.on('finish', () => resolve(filepath));
      writer.on('error', reject);
    });
  }
}
