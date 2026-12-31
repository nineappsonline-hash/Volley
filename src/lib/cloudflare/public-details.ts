import 'server-only';
import {migratedAuthCall} from './migrated-auth';
export async function nativePublicDetails<T>(body:Record<string,unknown>):Promise<T>{return await migratedAuthCall('/public/details',body) as T;}
