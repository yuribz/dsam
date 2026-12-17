import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, catchError, shareReplay, throwError } from 'rxjs';

export type AssetKind = 'raster' | 'pixel' | 'vector' | 'audio' | 'model';

/** Mirrors Dsam.Api.Models.Asset (JSON uses camelCase). */
export interface Asset {
  id: string;
  name: string;
  kind: AssetKind;
  extension: string;
  size: number;
  createdUtc: string;
  updatedUtc: string;
}

/** How full the user's library is, in bytes. All modes share one limit. */
export interface StorageUsage {
  used: number;
  limit: number;
}

export type ConvertKind = 'model' | 'image' | 'audio';

export interface ConverterInfo {
  available: boolean;
  /** Output formats that work on this server, e.g. ["png","jpg","bmp"]. */
  formats: string[];
  /** Accepted input extensions, e.g. [".png",".bmp"]. */
  inputs: string[];
}

export interface SaveRequest {
  /** Existing asset id to overwrite. Omit to create a new one. */
  id?: string | null;
  kind: AssetKind;
  name: string;
  blob: Blob;
  /** Only its extension matters to the server, e.g. "asset.png". */
  filename: string;
}

/** All calls to the .NET backend live here. The dev proxy forwards /api to it. */
@Injectable({ providedIn: 'root' })
export class AssetService {
  private http = inject(HttpClient);
  private readonly base = '/api/assets';
  /** The server's converter capabilities, fetched once and shared by every editor. */
  private capabilities?: Observable<Record<ConvertKind, ConverterInfo>>;

  list(kind: AssetKind): Observable<Asset[]> {
    return this.http.get<Asset[]>(this.base, { params: { kind } });
  }

  usage(): Observable<StorageUsage> {
    return this.http.get<StorageUsage>(`${this.base}/usage`);
  }

  download(asset: Asset): Observable<Blob> {
    return this.http.get(`${this.base}/${asset.id}/file`, { responseType: 'blob' });
  }

  save(req: SaveRequest): Observable<Asset> {
    const form = new FormData();
    form.append('name', req.name);
    form.append('file', req.blob, req.filename);

    if (req.id) {
      return this.http.put<Asset>(`${this.base}/${req.id}`, form);
    }
    form.append('kind', req.kind);
    return this.http.post<Asset>(this.base, form);
  }

  remove(id: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/${id}`);
  }

  /** What the server's converters can do, per kind. Only installed formats are listed. Asked once per session. */
  converters(): Observable<Record<ConvertKind, ConverterInfo>> {
    return (this.capabilities ??= this.http.get<Record<ConvertKind, ConverterInfo>>('/api/convert/capabilities').pipe(
      catchError(err => {
        this.capabilities = undefined; // ask again next time instead of remembering the failure
        return throwError(() => err);
      }),
      shareReplay(1),
    ));
  }

  /** Sends a file to the server and gets it back in another format. Nothing is saved. */
  convert(kind: ConvertKind, file: Blob, filename: string, to: string): Observable<Blob> {
    const form = new FormData();
    form.append('file', file, filename); // only the extension matters: the server checks it
    return this.http.post(`/api/convert/${kind}`, form, { params: { to }, responseType: 'blob' });
  }
}
