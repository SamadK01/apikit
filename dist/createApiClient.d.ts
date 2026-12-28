import { ApiKitConfig, ApiRequestConfig, UseApiReturn } from './types';
export declare function createApiClient(customConfig: ApiKitConfig): {
    config: ApiKitConfig;
    get<T = any>(url: string, reqConfig?: Partial<ApiRequestConfig>): Promise<{
        data: T | null;
        error: import("./types").ApiError | null;
        status?: number;
        raw?: any;
    }>;
    post<T = any>(url: string, data?: any, reqConfig?: Partial<ApiRequestConfig>): Promise<{
        data: T | null;
        error: import("./types").ApiError | null;
        status?: number;
        raw?: any;
    }>;
    put<T = any>(url: string, data?: any, reqConfig?: Partial<ApiRequestConfig>): Promise<{
        data: T | null;
        error: import("./types").ApiError | null;
        status?: number;
        raw?: any;
    }>;
    patch<T = any>(url: string, data?: any, reqConfig?: Partial<ApiRequestConfig>): Promise<{
        data: T | null;
        error: import("./types").ApiError | null;
        status?: number;
        raw?: any;
    }>;
    del<T = any>(url: string, reqConfig?: Partial<ApiRequestConfig>): Promise<{
        data: T | null;
        error: import("./types").ApiError | null;
        status?: number;
        raw?: any;
    }>;
    request<T = any>(reqConfig: ApiRequestConfig): Promise<{
        data: T | null;
        error: import("./types").ApiError | null;
        status?: number;
        raw?: any;
    }>;
    upload<T = any>(url: string, formData: any, reqConfig?: Partial<ApiRequestConfig>): Promise<{
        data: T | null;
        error: import("./types").ApiError | null;
        status?: number;
        raw?: any;
    }>;
    useApi<T = any>(): UseApiReturn<T>;
};
