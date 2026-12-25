import { readPage, readPageQuery } from "../../../src/dtos/read-page.dto";

describe("bounded read pages", () => {
    it.each([{limit:"0"},{limit:"101"},{limit:["1","2"]},{before:"bad"},{extra:"1"}])("rejects invalid query %j", value => {
        expect(readPageQuery.safeParse(value).success).toBe(false);
    });
    it("uses bounded defaults and a continuation only when another row exists", () => {
        expect(readPageQuery.parse({})).toEqual({limit:24});
        expect(readPage([{id:"a"},{id:"b"}],1)).toEqual({items:[{id:"a"}],nextBefore:"a"});
        expect(readPage([{id:"a"}],1)).toEqual({items:[{id:"a"}],nextBefore:null});
        expect(readPage([],1)).toEqual({items:[],nextBefore:null});
    });
});
