import { ReadOnlySession as Session, type LibraryData, type Scope } from '../core/readOnly';
export { toolList, type Scope } from '../core/readOnly';
export type LabData = LibraryData;
export class ReadOnlySession extends Session {
  constructor(data: LibraryData, scope: Scope, personal = false) {
    super({...data,demo:true},scope,personal);
  }
}
