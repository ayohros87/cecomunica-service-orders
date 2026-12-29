// Solo emulador: devuelve FieldValue/Timestamp a admin.firestore si el runtime emulado los perdió.
const M=require('module');const o=M._load;const memo=new WeakMap();
M._load=function(req,parent,main){const x=o.apply(this,arguments);
 if(req!=='firebase-admin'||!process.env.FUNCTIONS_EMULATOR||!x)return x;
 if(memo.has(x))return memo.get(x);
 const w=new Proxy(x,{get(t,k){const v=Reflect.get(t,k);if(k!=='firestore'||typeof v!=='function')return v;
  return new Proxy(v,{get(f,p){const y=Reflect.get(f,p);return y!==undefined?y:o.call(M,'firebase-admin/firestore',parent,false)[p]}})}});
 memo.set(x,w);return w};
