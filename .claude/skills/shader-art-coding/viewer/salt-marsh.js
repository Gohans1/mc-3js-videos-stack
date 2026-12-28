(function(){
  const WASM='/*MARSH_WASM*/';
  const CODES=["","socket_compatibility_conflict","outlet_reachability_blocked","water_elevation_and_socket_conflict","water_elevation_mismatch","socket_kind_conflict"];
  const FW=384,FH=384,CW=9,CH=7;
  const ex=new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(atob(WASM),(c)=>c.charCodeAt(0)))).exports;
  if(ex.__wasm_call_ctors)ex.__wasm_call_ctors();
  function solveSaltMarsh(seed){
    const fN=FW*FH*4,cN=CW*CH*4;
    const sizes=[[fN*4,16],[cN*4,16],[10*8,16],[512,16]];
    const [fp,cp,mp,rp]=sizes.map(([size,align])=>ex.blood_alloc(size,align)>>>0);
    const free=()=>[fp,cp,mp,rp].forEach((at,i)=>ex.blood_free(at,sizes[i][0]));
    try{
      const len=ex.marsh_solve(seed|0,fp,fN,cp,cN,mp,10,rp,512);
      const mem=ex.memory.buffer;
      const meta=new Float64Array(mem,mp,10);
      const res={ok:meta[0]!==0,seed,cols:CW,rows:CH,backtracks:meta[4],steps:meta[5]};
      if(res.ok)res.verification={channelCells:meta[1],leveeCells:meta[2],sinkCells:meta[3]};
      else res.failure={constraint:CODES[meta[8]],failingCell:{col:meta[6],row:meta[7]},reason:new TextDecoder().decode(new Uint8Array(mem,rp,len))};
      res.textures={fieldWidth:FW,fieldHeight:FH,cellWidth:CW,cellHeight:CH,
        fieldTex:new Float32Array(mem,fp,fN).slice(),cellTex:new Float32Array(mem,cp,cN).slice(),minLeveeCrest:meta[9]<0?null:meta[9]};
      return res;
    }finally{free();}
  }
  globalThis.SaltMarshSolver={PUBLISHED_FAILED_SEED:ex.marsh_published_failed_seed(),DATUM:{TEST_TIDE:ex.marsh_test_tide()},solveSaltMarsh};
})();
