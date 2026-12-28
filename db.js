const FinanceDB=(()=>{
  const N='finanze-pwa',V=2;
  const S=['accounts','budgets','commitments','expectedIncomes','goals','liabilities','movements','settings','weddingProjects'];
  let dbPromise=null;

  function open(){
    if(dbPromise)return dbPromise;
    dbPromise=new Promise((resolve,reject)=>{
      const request=indexedDB.open(N,V);
      request.onupgradeneeded=()=>{
        const db=request.result;
        for(const store of S){
          if(!db.objectStoreNames.contains(store)){
            db.createObjectStore(store,{keyPath:store==='settings'?'key':'id',autoIncrement:store!=='settings'&&store!=='weddingProjects'});
          }
        }
      };
      request.onsuccess=()=>{
        const db=request.result;
        db.onversionchange=()=>{db.close();dbPromise=null;};
        resolve(db);
      };
      request.onerror=()=>{dbPromise=null;reject(request.error);};
    });
    return dbPromise;
  }

  async function getAll(store){
    const db=await open();
    return new Promise((resolve,reject)=>{
      const request=db.transaction(store,'readonly').objectStore(store).getAll();
      request.onsuccess=()=>resolve(request.result||[]);
      request.onerror=()=>reject(request.error);
    });
  }

  async function get(store,key){
    const db=await open();
    return new Promise((resolve,reject)=>{
      const request=db.transaction(store,'readonly').objectStore(store).get(key);
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error);
    });
  }

  async function put(store,value){
    const db=await open();
    return new Promise((resolve,reject)=>{
      const request=db.transaction(store,'readwrite').objectStore(store).put(value);
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error);
    });
  }

  async function add(store,value){
    const db=await open();
    return new Promise((resolve,reject)=>{
      const request=db.transaction(store,'readwrite').objectStore(store).add(value);
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error);
    });
  }

  async function remove(store,key){
    const db=await open();
    return new Promise((resolve,reject)=>{
      const request=db.transaction(store,'readwrite').objectStore(store).delete(key);
      request.onsuccess=()=>resolve();
      request.onerror=()=>reject(request.error);
    });
  }

  async function clear(store){
    const db=await open();
    return new Promise((resolve,reject)=>{
      const request=db.transaction(store,'readwrite').objectStore(store).clear();
      request.onsuccess=()=>resolve();
      request.onerror=()=>reject(request.error);
    });
  }

  async function clearAll(){for(const store of S)await clear(store);}

  async function exportAll(){
    const payload={version:1,exportedAt:new Date().toISOString(),stores:{}};
    for(const store of S)payload.stores[store]=await getAll(store);
    return payload;
  }

  async function importAll(payload){
    // Never clear real financial data before checking the complete backup.
    if(payload?.version!==1||!payload.stores||
      S.some(store=>(store!=='weddingProjects'||payload.stores[store]!==undefined)&&
        (!Array.isArray(payload.stores[store])||
        payload.stores[store].some(entry=>!entry||typeof entry!=='object'||
          entry[store==='settings'?'key':'id']==null)))){
      throw new Error('Backup incompleto o non valido. Nessun dato è stato modificato.');
    }
    // One transaction for every store: an error aborts the entire restore.
    const db=await open();
    return new Promise((resolve,reject)=>{
      // Older version-1 backups have no weddingProjects store. Preserve its data
      // when restoring such a backup, rather than silently deleting it.
      const included=S.filter(key=>Array.isArray(payload.stores[key]));
      const tx=db.transaction(included,'readwrite');
      tx.oncomplete=()=>resolve();
      tx.onerror=()=>reject(tx.error||new Error('Ripristino non riuscito.'));
      tx.onabort=()=>reject(tx.error||new Error('Ripristino annullato: dati originali conservati.'));
      for(const key of included){
        const store=tx.objectStore(key);
        store.clear();
        for(const record of payload.stores[key])store.put(record);
      }
    });
  }

  // One IndexedDB transaction guarantees a complete plan migration or no changes.
  // Movements are NEVER cleared, preserving the historic ledger.
  async function replacePlanningStores(data){
    const keys=S.filter(k=>k!=='movements'&&k!=='weddingProjects');
    if(!data||keys.some(k=>!Array.isArray(data[k])))throw Error('Piano incompleto.');
    const db=await open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(keys,'readwrite');
      tx.oncomplete=()=>resolve();
      tx.onerror=()=>reject(tx.error||new Error('Aggiornamento non completato.'));
      tx.onabort=()=>reject(tx.error||new Error('Aggiornamento annullato.'));
      for(const key of keys){
        const store=tx.objectStore(key);
        store.clear();
        for(const entry of data[key])store.put(entry);
      }
    });
  }

  async function receiveExpectedIncome(id,accountId,amount,date){
    const sum=Number(amount);
    if(!Number.isFinite(sum)||sum<=0||!Number.isInteger(Number(id))||!Number.isInteger(Number(accountId))||
       !/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('Dati incasso non validi.');
    const db=await open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['accounts','expectedIncomes','movements'],'readwrite');
      tx.oncomplete=()=>resolve();
      tx.onerror=()=>reject(tx.error||new Error('Salvataggio non completato.'));
      tx.onabort=()=>reject(tx.error||new Error('Incasso annullato.'));
      const incomes=tx.objectStore('expectedIncomes'),accounts=tx.objectStore('accounts');
      let income=null,account=null;
      const r1=incomes.get(Number(id));
      r1.onsuccess=()=>{
        income=r1.result;
        if(!income||income.archived||income.status==='received'){tx.abort();return}
        const r2=accounts.get(Number(accountId));
        r2.onsuccess=()=>{
          account=r2.result;
          if(!account||account.archived||account.protected){tx.abort();return}
          account.balance=Number(account.balance||0)+sum;
          income.status='received';income.receivedDate=date;income.accountId=account.id;income.receivedAmount=sum;
          accounts.put(account);incomes.put(income);
          tx.objectStore('movements').add({
            type:'income',date,title:income.name,amount:sum,accountId:account.id,
            category:'Incasso credito',expectedIncomeId:income.id
          });
        };
      };
    });
  }

  // The receipt and balance update are one transaction: no partial salary credit.
  async function recordSalary(amount,accountId,spendingAccountId,date){
    const sum=Math.round(Number(amount)*100)/100,accountKey=Number(accountId);
    if(!Number.isFinite(sum)||sum<=0||!Number.isInteger(accountKey)||
      !/^\d{4}-\d{2}-\d{2}$/.test(String(date)))throw Error('Dati stipendio non validi.');
    const db=await open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['accounts','movements','settings'],'readwrite');
      tx.oncomplete=()=>resolve();
      tx.onerror=()=>reject(tx.error||new Error('Salvataggio non completato.'));
      tx.onabort=()=>reject(tx.error||new Error('Operazione annullata o stipendio già registrato.'));
      const movements=tx.objectStore('movements'),accounts=tx.objectStore('accounts');
      const r=movements.getAll();
      r.onsuccess=()=>{
        if(r.result.some(x=>x.type==='income'&&x.salaryGuide===true&&x.date===date)){tx.abort();return}
        const accountRequest=accounts.get(accountKey);
        accountRequest.onsuccess=()=>{
          const account=accountRequest.result;
          if(!account||account.archived||account.protected){tx.abort();return}
          account.balance=Math.round((Number(account.balance||0)+sum)*100)/100;
          accounts.put(account);
          movements.add({type:'income',date,title:'Stipendio',category:'Stipendio',
            amount:sum,accountId:account.id,salaryGuide:true});
          if(Number.isInteger(Number(spendingAccountId)))
            tx.objectStore('settings').put({key:'salaryGuideSpendingAccount',value:Number(spendingAccountId)});
        };
      };
    });
  }

  // One transaction protects all four records from partial or duplicate payments.
  async function payScheduledCommitment(commitmentId,accountId,amount,date){
    const id=Number(commitmentId),aid=Number(accountId),sum=Math.round(Number(amount)*100)/100;
    if(!Number.isInteger(id)||id<=0||!Number.isInteger(aid)||aid<=0||
      !Number.isFinite(sum)||sum<=0||!/^\d{4}-\d{2}-\d{2}$/.test(String(date)))
      throw Error('Dati pagamento non validi.');
    const db=await open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['accounts','commitments','liabilities','movements'],'readwrite');
      const accounts=tx.objectStore('accounts'),commitments=tx.objectStore('commitments'),
        liabilities=tx.objectStore('liabilities'),movements=tx.objectStore('movements');
      let fault=null;
      const fail=msg=>{fault=new Error(msg);tx.abort()};
      tx.oncomplete=()=>resolve();
      tx.onerror=()=>{if(!fault)fault=tx.error||Error('Pagamento non riuscito.')};
      tx.onabort=()=>reject(fault||tx.error||Error('Pagamento annullato senza modifiche.'));
      commitments.get(id).onsuccess=e=>{
        const item=e.target.result;
        if(!item||item.active===false||item.archived||item.paidDate)
          return fail('Questa rata risulta già pagata o disattivata.');
        accounts.get(aid).onsuccess=e=>{
          const account=e.target.result;
          if(!account||account.archived||account.protected)
            return fail('Seleziona un conto attivo.');
          if(Number(account.balance||0)+0.000001<sum)
            return fail('Saldo del conto insufficiente.');
          liabilities.getAll().onsuccess=e=>{
            const related=e.target.result.find(l=>
              (item.liabilityId!=null&&Number(l.id)===Number(item.liabilityId))||
              (item.liabilityKey&&l.scheduleKey===item.liabilityKey));
            commitments.getAll().onsuccess=e=>{
              const others=e.target.result;
              const finalSettlement=related&&Number(related.finalPayment||0)>0&&related.finalPaymentDate===item.dueDate&&Math.abs(Number(item.amount||0)-Number(related.finalPayment||0))<.02;
              if(finalSettlement){
                if(Math.abs(sum-Number(related.finalPayment))>.005)return fail('Il saldo finale non coincide con il conteggio previsto. Aggiorna il finanziamento prima di chiuderlo.');
                const priorOpen=others.some(x=>x.id!==id&&!x.archived&&x.active!==false&&!x.paidDate&&x.dueDate<item.dueDate&&
                  (Number(x.liabilityId)===Number(related.id)||!!(related.scheduleKey&&x.liabilityKey===related.scheduleKey)));
                if(priorOpen)return fail('C’è una rata precedente ancora aperta. Confermala prima di registrare il saldo finale.');
              }
              accounts.put({...account,balance:Math.round((Number(account.balance||0)-sum)*100)/100});
              const paid={...item,accountId:aid,active:false,paidDate:date,paidAmount:sum};
              commitments.put(paid);
              const undo={version:1,kind:'commitment',before:item,after:paid,liabilityBefore:related||null,liabilityAfter:null,successor:null};
              const createSuccessor=copy=>{undo.successor={...copy,generatedFromCommitmentId:id};commitments.add(undo.successor)};
              if(related){
                const l={...related};
                const final=Number(l.finalPayment||0)>0&&l.finalPaymentDate===item.dueDate&&
                  Math.abs(Number(item.amount||0)-Number(l.finalPayment||0))<.02;
                if(final){
                  l.completed=true;l.monthly=0;l.remaining=0;
                  l.installmentsRemaining=0;l.nextDueDate='';
                }else{
                  if(l.remaining!=null&&Number.isFinite(Number(l.remaining)))
                    l.remaining=Math.max(0,Number(l.remaining)-sum);
                  if(l.installmentsRemaining!=null)
                    l.installmentsRemaining=Math.max(0,Number(l.installmentsRemaining)-1);
                  l.completedInstallments=Number(l.completedInstallments||0)+1;
                  const byCount=l.installmentsRemaining!=null&&l.installmentsRemaining<=0;
                  const byResidual=l.remaining!=null&&l.remaining<=0;
                  const byEnd=l.recurrenceEnd&&item.dueDate>=l.recurrenceEnd;
                  if(Number(l.finalPayment||0)>0&&(byCount||byEnd)){
                    l.regularMonthly=l.regularMonthly??l.monthly;
                    l.monthly=0;l.monthlyPhaseComplete=true;
                    l.nextDueDate=l.finalPaymentDate||'';
                  }else if(!Number(l.finalPayment||0)&&(byCount||byResidual||
                    (l.finalDueDate&&item.dueDate>=l.finalDueDate))){
                    l.completed=true;l.monthly=0;l.nextDueDate='';
                  }else{
                    const next=FinanceEngine.nextDateByCadence(item.dueDate,'Mensile',
                      l.firstDueDate?FinanceEngine.parse(l.firstDueDate).getDate():item.anchorDay);
                    if(next)l.nextDueDate=next;
                  }
                }
                liabilities.put(l);undo.liabilityAfter=l;
                const cutoff=l.recurrenceEnd||l.finalDueDate||'',next=l.nextDueDate;
                const finalNext=!!(l.monthlyPhaseComplete&&Number(l.finalPayment||0)>0&&next===l.finalPaymentDate);
                const expected=finalNext?Number(l.finalPayment):FinanceEngine.liabilityAmountForMonth(l,String(next||'').slice(0,7));
                const exists=others.some(x=>x.id!==id&&x.dueDate&&(!x.archived&&x.active!==false||x.paidDate)&&
                  (Number(x.liabilityId)===Number(l.id)||!!(l.scheduleKey&&x.liabilityKey===l.scheduleKey))&&
                  Math.abs(Number(x.amount||0)-expected)<.005&&String(x.dueDate).slice(0,7)===String(next||'').slice(0,7)&&Math.abs((FinanceEngine.parse(x.dueDate)-FinanceEngine.parse(next))/86400000)<=3);
                if(!l.completed&&next&&expected>0&&!exists&&(finalNext||!cutoff||next<=cutoff)){
                  createSuccessor({name:l.name||(finalNext?'Pagamento finale':'Rata'),amount:expected,dueDate:next,cadence:finalNext?'Una tantum':'Mensile',estimated:false,active:true,recurring:!finalNext,generated:true,accountId:l.accountId||null,liabilityId:l.id,liabilityKey:l.scheduleKey||'',note:finalNext?'Pagamento finale collegato al finanziamento':'Scadenza collegata al piano rate'});
                }
              }else if(item.recurring===true){
                const anchor=FinanceEngine.monthAnchor(item.dueDate,item.anchorDay);
                const next=FinanceEngine.nextDateByCadence(item.dueDate,item.cadence,anchor);
                if(next&&(!item.recurrenceEnd||next<=item.recurrenceEnd)&&!others.some(c=>!c.archived&&c.active!==false&&!c.paidDate&&
                  c.dueDate===next&&String(c.name)===String(item.name))){
                  const copy={...item};delete copy.id;delete copy.paidDate;
                  delete copy.paidAmount;copy.active=true;copy.generated=true;copy.dueDate=next;copy.anchorDay=anchor;
                  delete copy.generatedFromCommitmentId;
                  createSuccessor(copy);
                }
              }
              movements.add({type:'expense',date,title:item.name||related?.name||'Scadenza',
                amount:sum,accountId:aid,category:related?'Rata':'Scadenza',
                commitmentId:id,...(related?{liabilityId:related.id}:{}),linkedUndo:undo});
            };
          };
        };
      };
    });
  }


  // Pay a wedding installment and debit the real account in one transaction.
  // Historical imported deposits are never replayed through this method.
  async function recordWeddingPayment(projectId,supplierId,installmentId,accountId,amount,date){
    const aid=Number(accountId),sum=Math.round(Number(amount)*100)/100;
    if(!Number.isInteger(aid)||aid<=0||!Number.isFinite(sum)||sum<=0||
       !/^\d{4}-\d{2}-\d{2}$/.test(String(date)))
      throw Error('Controlla importo, data e conto.');
    const db=await open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['weddingProjects','accounts','movements'],'readwrite');
      const projects=tx.objectStore('weddingProjects'),accounts=tx.objectStore('accounts'),
        movements=tx.objectStore('movements');
      let fault=null;
      const fail=msg=>{fault=new Error(msg);tx.abort()};
      tx.oncomplete=()=>resolve();
      tx.onerror=()=>{if(!fault)fault=tx.error||Error('Pagamento non riuscito.')};
      tx.onabort=()=>reject(fault||tx.error||Error('Pagamento annullato senza addebiti.'));
      projects.get(String(projectId)).onsuccess=e=>{
        const project=e.target.result;
        const supplier=project?.suppliers?.find(x=>x.id===supplierId);
        const installment=supplier?.installments?.find(x=>x.id===installmentId);
        if(!installment||installment.historical)return fail('Pagamento non disponibile.');
        const remaining=Math.round((Number(installment.gross||0)-
          Number(installment.paidByMe||0)-Number(installment.paidByOthers||0))*100)/100;
        if(sum>remaining+0.001)return fail('L’importo supera il residuo della scadenza.');
        accounts.get(aid).onsuccess=e=>{
          const account=e.target.result;
          if(!account||account.archived||account.protected)
            return fail('Seleziona un conto spendibile e attivo.');
          if(Number(account.balance||0)+0.00001<sum)
            return fail('Saldo insufficiente sul conto selezionato.');
          const before=JSON.parse(JSON.stringify(installment));
          account.balance=Math.round((Number(account.balance||0)-sum)*100)/100;
          installment.paidByMe=Math.round((Number(installment.paidByMe||0)+sum)*100)/100;
          installment.paidDate=date;
          const req=movements.add({type:'expense',date,title:supplier.name+' · '+installment.label,
            amount:sum,accountId:aid,category:'Matrimonio',weddingProjectId:project.id,
            weddingSupplierId:supplierId,weddingInstallmentId:installmentId,linkedUndo:{version:1,kind:'wedding',before}});
          req.onsuccess=()=>{
            installment.paymentMovementIds=[...(installment.paymentMovementIds||[]),req.result];
            accounts.put(account);projects.put(project);
          };
        };
      };
    });
  }


  // Local-only, atomic adjustment of an existing private wedding forecast and
  // one recurring expense. No changes to account balances, movements or goals.
  async function applyWeddingAdjustment(patch){
    if(!patch||patch.kind!=='finanze-wedding-adjustment'||patch.version!==1||
      typeof patch.patchId!=='string'||!patch.patchId||
      patch.projectId!=='wedding-main'||
      !Array.isArray(patch.extraRecurrences)||!patch.recurringCommitment)
      throw Error('Aggiornamento non valido.');
    const auto=patch.automatedSavings,c=patch.recurringCommitment;
    const finite=n=>Number.isFinite(Number(n))&&Number(n)>=0&&Number(n)<1000000;
    const date=d=>/^\d{4}-\d{2}-\d{2}$/.test(String(d||''));
    if((auto&&(!finite(auto.monthlyAmount)||Number(auto.dayOfMonth)<1||Number(auto.dayOfMonth)>28||
      !Array.isArray(auto.buckets)||auto.buckets.length!==2||
      auto.buckets.some(x=>typeof x.label!=='string'||!x.label||
        !finite(x.share)||Number(x.share)>1)||
      Math.abs(auto.buckets.reduce((a,x)=>a+Number(x.share),0)-1)>0.00001))||
      patch.extraRecurrences.some(x=>!x.id||!x.label||!finite(x.amount)||
        !date(x.firstDue)||!Number.isInteger(x.everyDays)||x.everyDays<7||x.everyDays>366)||
      typeof c.name!=='string'||!c.name||!finite(c.amount)||!date(c.dueDate)||
      typeof c.cadence!=='string'||c.cadence!=='Ogni 21 giorni'||
      (c.supersedesDueDate!=null&&(!date(c.supersedesDueDate)||
        c.supersedesDueDate===c.dueDate)))
      throw Error('La ripartizione o la ricorrenza non è valida.');
    const db=await open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['weddingProjects','commitments'],'readwrite');
      const projects=tx.objectStore('weddingProjects'),commitments=tx.objectStore('commitments');
      let fault=null,skipped=false;
      const fail=message=>{fault=Error(message);tx.abort()};
      tx.oncomplete=()=>resolve({skipped});
      tx.onerror=()=>{if(!fault)fault=tx.error||Error('Aggiornamento non riuscito.')};
      tx.onabort=()=>reject(fault||tx.error||Error('Aggiornamento annullato.'));
      projects.get(patch.projectId).onsuccess=e=>{
        const project=e.target.result;
        if(!project)return fail('Importa prima il piano privato Matrimonio.');
        if((project.appliedAdjustmentIds||[]).includes(patch.patchId)){skipped=true;return}
        commitments.getAll().onsuccess=e=>{
          const items=e.target.result;
          const norm=x=>String(x||'').trim().toLocaleLowerCase('it-IT');
          const existing=items.filter(x=>norm(x.name)===norm(c.name)&&
            !x.archived&&!x.paidDate&&x.active!==false);
          if(existing.length>1)return fail('Scadenze attive duplicate. Controlla il piano.');
          if(existing.length===1&&existing[0].dueDate!==c.dueDate&&
            existing[0].dueDate!==c.supersedesDueDate)
            return fail('Esiste già una scadenza attiva con data diversa. Verificala prima di importare.');
          if(existing.length===1){
            const x=existing[0];
            // Reschedule only an unpaid active item explicitly identified by
            // supersedesDueDate. Paid history, movements and account balances
            // are not part of this transaction.
            commitments.put({...x,amount:Number(c.amount),dueDate:c.dueDate,
              cadence:c.cadence,recurring:true,estimated:true,
              note:[x.note,'Intervallo indicativo di 21 giorni'].filter(Boolean).join(' · ')});
          }else{
            const last=items.filter(x=>norm(x.name)===norm(c.name)&&x.accountId!=null)
              .sort((a,b)=>String(b.dueDate||'').localeCompare(String(a.dueDate||'')))[0];
            commitments.add({name:c.name,amount:Number(c.amount),dueDate:c.dueDate,
              cadence:c.cadence,recurring:true,active:true,estimated:true,
              accountId:last?.accountId||null,note:'Intervallo indicativo di 21 giorni'});
          }
          // A correction-only file must not overwrite an existing personalized
          // XME bucket allocation.
          if(auto)project.automatedSavings=auto;
          project.forecast=project.forecast||{};
          const previous=project.forecast.extraRecurrences||[];
          project.forecast.extraRecurrences=[
            ...previous.filter(x=>!patch.extraRecurrences.some(y=>y.id===x.id)),
            ...patch.extraRecurrences
          ];
          project.appliedAdjustmentIds=[...(project.appliedAdjustmentIds||[]),patch.patchId];
          projects.put(project);
        };
      };
    });
  }


  // Private, self-contained reconciliation from calendar + prior local export.
  // Intentionally does not open accounts, goals or movements for writing.
  // Importing twice must not reproduce bills or reset personal changes.
  async function applyUnifiedReconciliation(patch){
    const validDate=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s);
    const finite=n=>Number.isFinite(Number(n))&&Number(n)>=0&&Number(n)<1000000;
    const norm=s=>String(s||'').trim().toLocaleLowerCase('it-IT');
    if(!patch||patch.kind!=='finanze-unified-reconciliation'||patch.version!==1||
      patch.projectId!=='wedding-main'||typeof patch.patchId!=='string'||!patch.patchId||
      !Array.isArray(patch.upsertCommitments)||patch.upsertCommitments.length>20||
      !Array.isArray(patch.archiveRecurring)||patch.archiveRecurring.length>15||
      !Array.isArray(patch.oneOffCommitments)||patch.oneOffCommitments.length>20||
      !patch.weddingProjectTemplate||patch.weddingProjectTemplate.id!=='wedding-main'||
      !Array.isArray(patch.weddingProjectTemplate.suppliers)||
      !patch.weddingProjectTemplate.forecast?.incomes)
      throw Error('Il file non è un aggiornamento unico di Finanze valido.');
    const recur=patch.weddingRecurrence;
    if(!recur||!validDate(recur.firstDue)||!finite(recur.amount)||!recur.id||
      !Number.isInteger(recur.everyDays)||recur.everyDays<7||recur.everyDays>365)
      throw Error('Ricorrenza privata non valida.');
    for(const c of [...patch.upsertCommitments,...patch.oneOffCommitments]){
      if(!c.name||!validDate(c.dueDate)||!finite(c.amount)||
        !['Mensile','Ogni 21 giorni','Una tantum'].includes(c.cadence))
        throw Error('Scadenza non valida: '+String(c.name||'?'));
    }
    const db=await open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['weddingProjects','commitments','movements'],'readwrite');
      const projects=tx.objectStore('weddingProjects');
      const commitments=tx.objectStore('commitments');
      const movements=tx.objectStore('movements');
      let fault=null,skipped=false,added=0,updated=0,archived=0;
      const warnings=[];
      const fail=msg=>{fault=Error(msg);tx.abort()};
      tx.oncomplete=()=>resolve({skipped,added,updated,archived,warnings});
      tx.onerror=()=>{if(!fault)fault=tx.error||Error('Riconciliazione fallita.')};
      tx.onabort=()=>reject(fault||tx.error||Error('Importazione annullata senza modifiche.'));
      projects.get(patch.projectId).onsuccess=e=>{
        const project=e.target.result||structuredClone(patch.weddingProjectTemplate);
        if((project.appliedAdjustmentIds||[]).includes(patch.patchId)){skipped=true;return}
        commitments.getAll().onsuccess=e=>{
          const records=e.target.result;
          movements.getAll().onsuccess=e=>{
            const existingMovements=e.target.result;
            const matches=(item,names)=>names.some(name=>norm(item.name)===norm(name));
            const openMatches=names=>records.filter(c=>matches(c,names)&&
              !c.archived&&!c.paidDate&&c.active!==false);
            const historical=names=>records.filter(c=>matches(c,names)&&c.paidDate)
              .sort((a,b)=>String(b.paidDate||'').localeCompare(String(a.paidDate||'')));
            const put=c=>{commitments.put(c);updated++};
            const insert=c=>{commitments.add(c);added++};
            // Update one active instance by name. Refuse to guess between
            // multiple active entries; do not disable or modify paid history.
            for(const spec of patch.upsertCommitments){
              const names=[spec.name,...(spec.aliases||[])];
              const active=openMatches(names);
              if(active.length>1)return fail('Più scadenze aperte per '+spec.name+
                ': risolvi il duplicato prima di importare.');
              if(active.length){
                const c=active[0];
                const old=String(c.dueDate||'');
                const allowed=(spec.allowedPreviousDates||[]).includes(old)||
                  old===spec.dueDate||
                  (!!spec.allowLaterSameDay&&old>spec.dueDate&&old.slice(8)===spec.dueDate.slice(8));
                if(!allowed){
                  warnings.push('Scadenza personalizzata mantenuta: '+spec.name+' ('+old+')');
                  continue;
                }
                // For later, already-advanced installments do not regress date.
                const due=old>spec.dueDate?old:spec.dueDate;
                const amount=Number(spec.amount);
                const shouldUpdate=Number(c.amount||0)!==amount||c.dueDate!==due||
                  c.cadence!==spec.cadence||c.recurring!==(spec.cadence!=='Una tantum');
                if(shouldUpdate)put({...c,amount,dueDate:due,cadence:spec.cadence,
                  recurring:spec.cadence!=='Una tantum',
                  estimated:!!spec.estimated,
                  variableAmount:!!spec.variableAmount,
                  note:[c.note,spec.note].filter(Boolean).join(' · ')});
              }else{
                const prior=historical(names);
                const due=spec.dueDate;
                // The last paid historical row remains untouched.
                const accountId=prior[0]?.accountId||null;
                insert({name:spec.name,amount:Number(spec.amount),dueDate:due,
                  cadence:spec.cadence,active:true,recurring:spec.cadence!=='Una tantum',
                  estimated:!!spec.estimated,variableAmount:!!spec.variableAmount,
                  accountId,note:spec.note||'Data indicativa'});
              }
            }
            // The old provider's recurring charges are closed, but paid
            // installments and their underlying expense movements remain.
            for(const spec of patch.archiveRecurring){
              for(const c of records.filter(x=>matches(x,[spec.name,...(spec.aliases||[])])&&
                !x.archived&&x.cadence==='Mensile'&&!x.liabilityId&&!x.liabilityKey)){
                put({...c,archived:true,active:false,
                  note:[c.note,spec.note].filter(Boolean).join(' · ')});
                archived++;
              }
            }
            for(const spec of patch.oneOffCommitments){
              const names=[spec.name,...(spec.aliases||[])];
              if(records.some(x=>matches(x,names)&&x.dueDate===spec.dueDate)|| 
                existingMovements.some(x=>x.type==='expense'&&matches({name:x.title},names)&&
                  Number(x.amount||0)===Number(spec.amount)&&
                  String(x.date||'').slice(0,7)===spec.dueDate.slice(0,7)))
                continue;
              insert({name:spec.name,amount:Number(spec.amount),dueDate:spec.dueDate,
                cadence:'Una tantum',recurring:false,active:true,estimated:true,
                note:spec.note||'Importo da calendario; verificare se già pagato'});
            }
            project.forecast=project.forecast||{};
            const recs=project.forecast.extraRecurrences||[];
            project.forecast.extraRecurrences=[
              ...recs.filter(x=>x.id!==recur.id),recur
            ];
            // Never overwrite a personal XME allocation already configured.
            if(!project.automatedSavings)project.automatedSavings=patch.automatedSavings;
            const f=project.forecast;
            const baseline=Number(f.monthlyBase||0);
            if(patch.forecastCorrection){
              const spec=patch.forecastCorrection;
              if((spec.baselineCandidates||[]).some(n=>Math.abs(baseline-Number(n))<.011))
                f.monthlyBase=Number(spec.targetMonthlyBase);
              else warnings.push('Budget mensile personalizzato non alterato ('+baseline+')');
              const oldExtra=Number(f.extraExpenses?.[spec.oneOffMonth]||0);
              if((spec.oneOffCandidates||[]).some(n=>Math.abs(oldExtra-Number(n))<.011)){
                f.extraExpenses=f.extraExpenses||{};
                f.extraExpenses[spec.oneOffMonth]=Number(spec.targetOneOffExpense);
              }else warnings.push('Extra del mese personalizzati non alterati ('+oldExtra+')');
            }
            project.reconciliation={
              date:patch.asOf||'',source:'Confronto backup locale e Google Calendar',
              checks:patch.verifiedExisting||[],notes:patch.requiresReview||[],
              warnings
            };
            project.appliedAdjustmentIds=[
              ...(project.appliedAdjustmentIds||[]),patch.patchId
            ];
            projects.put(project);
          };
        };
      };
    });
  }

  // Update one forecast and its backward-compatible wedding export in one transaction.
  async function setSalaryForecast(month,amount){
    const value=Math.round(Number(amount)*100)/100;
    if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||!Number.isFinite(value)||value<0||value>10000000)
      throw Error('Controlla mese e importo.');
    const db=await open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['settings','weddingProjects'],'readwrite'),settings=tx.objectStore('settings'),projects=tx.objectStore('weddingProjects');
      tx.oncomplete=()=>resolve(value);tx.onabort=()=>reject(tx.error||Error('Aggiornamento annullato.'));
      const request=settings.get('salaryForecastByMonth');
      request.onsuccess=()=>{
        const previous=request.result?.value||{};
        const getProject=projects.get('wedding-main');
        getProject.onsuccess=()=>{
          const p=getProject.result;
          const map={...(p?.forecast?.incomes||{}),...previous,[month]:value};
          settings.put({key:'salaryForecastByMonth',value:map});
          if(p){p.forecast={...(p.forecast||{}),incomes:map};projects.put(p)}
        };
      };
    });
  }

  // Ordinary movement writes are atomic across account, budget and ledger.
  async function recordMovement(input){
    const sum=Math.round(Number(input?.amount)*100)/100,aid=Number(input?.accountId),kind=input?.type;
    const bid=input?.budgetId==null?null:Number(input.budgetId);
    if(!Number.isFinite(sum)||sum<=0||!Number.isInteger(aid)||aid<=0||
      !['expense','income'].includes(kind)||!/^\d{4}-\d{2}-\d{2}$/.test(input.date))
      throw Error('Controlla importo, portafoglio e data.');
    const db=await open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['accounts','budgets','movements'],'readwrite'),accounts=tx.objectStore('accounts'),budgets=tx.objectStore('budgets'),movements=tx.objectStore('movements');
      let fault=null,newId=null;
      const fail=msg=>{fault=Error(msg);tx.abort()};
      tx.oncomplete=()=>resolve(newId);tx.onabort=()=>reject(fault||tx.error||Error('Registrazione annullata.'));
      accounts.get(aid).onsuccess=e=>{
        const a=e.target.result;if(!a||a.archived)return fail('Portafoglio non disponibile.');
        if(kind==='expense'&&Number(a.balance||0)<sum)return fail('Saldo insufficiente su questo conto.');
        const finish=b=>{
          accounts.put({...a,balance:Math.round((Number(a.balance||0)+(kind==='income'?sum:-sum))*100)/100});
          if(b)budgets.put({...b,spent:Math.round((Number(b.spent||0)+sum)*100)/100});
          const add=movements.add({type:kind,date:input.date,title:String(input.title||'').trim()||(kind==='expense'?'Spesa':'Entrata'),amount:sum,accountId:aid,budgetId:b?.id??null,category:b?.name||String(input.category||''),quickEntry:true,budgetCycle:input.budgetCycle||null});
          add.onsuccess=()=>{newId=add.result};
        };
        if(kind==='expense'&&bid!==null){budgets.get(bid).onsuccess=e=>{const b=e.target.result;if(!b||b.archived)return fail('Categoria non disponibile.');finish(b)}}else finish(null);
      };
    });
  }
  async function recordTransfer(input){
    const sum=Math.round(Number(input?.amount)*100)/100,fromId=Number(input?.accountId),toId=Number(input?.toAccountId);
    if(!Number.isFinite(sum)||sum<=0||!Number.isInteger(fromId)||!Number.isInteger(toId)||fromId<=0||toId<=0||fromId===toId||!/^\d{4}-\d{2}-\d{2}$/.test(input.date))
      throw Error('Controlla conti, importo e data.');
    const db=await open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['accounts','movements'],'readwrite'),accounts=tx.objectStore('accounts'),movements=tx.objectStore('movements');
      let fault=null,newId=null;const fail=msg=>{fault=Error(msg);tx.abort()};
      tx.oncomplete=()=>resolve(newId);tx.onabort=()=>reject(fault||tx.error||Error('Trasferimento annullato.'));
      accounts.get(fromId).onsuccess=e=>{
        const from=e.target.result;if(!from||from.archived||Number(from.balance||0)<sum)return fail('Conto di partenza non disponibile o saldo insufficiente.');
        accounts.get(toId).onsuccess=e=>{
          const to=e.target.result;if(!to||to.archived)return fail('Conto di destinazione non disponibile.');
          accounts.put({...from,balance:Math.round((Number(from.balance||0)-sum)*100)/100});
          accounts.put({...to,balance:Math.round((Number(to.balance||0)+sum)*100)/100});
          const add=movements.add({type:'transfer',date:input.date,title:'Trasferimento '+from.name+' → '+to.name,amount:sum,accountId:fromId,toAccountId:toId,category:'Trasferimento',quickEntry:true});
          add.onsuccess=()=>{newId=add.result};
        };
      };
    });
  }

  // Soldi prestati o anticipati: muovono il saldo senza contare come spesa o entrata.
  function creditTransaction(work){
    return open().then(db=>new Promise((resolve,reject)=>{
      const tx=db.transaction(['accounts','movements','settings'],'readwrite');
      const stores={accounts:tx.objectStore('accounts'),movements:tx.objectStore('movements'),settings:tx.objectStore('settings')};
      let fault=null;const fail=msg=>{fault=Error(msg);tx.abort()};
      tx.oncomplete=()=>resolve();tx.onabort=()=>reject(fault||tx.error||Error('Operazione annullata.'));
      stores.settings.get('credits').onsuccess=e=>{
        const list=e.target.result?.value||[];
        work(stores,list,fail,next=>stores.settings.put({key:'credits',value:next}));
      };
    }));
  }
  const toCents=n=>Math.round(Number(n)*100)/100;
  function moveForCredit(stores,fail,{accountId,amount,direction,date,title},done){
    stores.accounts.get(Number(accountId)).onsuccess=e=>{
      const a=e.target.result;if(!a||a.archived)return fail('Portafoglio non disponibile.');
      const balance=toCents(Number(a.balance||0)+(direction==='in'?amount:-amount));
      if(balance<0)return fail('Saldo insufficiente su questo conto.');
      stores.accounts.put({...a,balance});
      const add=stores.movements.add({type:'credit',direction,date,title,amount,accountId:a.id,category:'Da riavere'});
      add.onsuccess=()=>done(add.result);
    };
  }
  async function addCredit(input){
    const amount=toCents(input?.amount),who=String(input?.who||'').trim();
    if(!who||!(amount>0))throw Error('Scrivi chi te li deve e l’importo.');
    const id=Date.now().toString(36)+Math.random().toString(36).slice(2,6);
    return creditTransaction((stores,list,fail,save)=>{
      const record={id,who,what:String(input.what||'').trim(),amount,returned:0,date:input.date,moves:[]};
      if(input.alreadyOut)return save([...list,record]);
      moveForCredit(stores,fail,{accountId:input.accountId,amount,direction:'out',date:input.date,title:'Prestati a '+who},moveId=>save([...list,{...record,moves:[moveId]}]));
    });
  }
  async function returnCredit(id,value,accountId,date){
    const amount=toCents(value);
    return creditTransaction((stores,list,fail,save)=>{
      const record=list.find(c=>c.id===id);if(!record)return fail('Voce non trovata.');
      if(!(amount>0)||amount>toCents(record.amount-record.returned))return fail('L’importo supera quello ancora da riavere.');
      moveForCredit(stores,fail,{accountId,amount,direction:'in',date,title:'Rientrati da '+record.who},moveId=>
        save(list.map(c=>c.id===id?{...c,returned:toCents(c.returned+amount),moves:[...c.moves,moveId]}:c)));
    });
  }
  async function removeCredit(id){
    return creditTransaction((stores,list,fail,save)=>{
      const record=list.find(c=>c.id===id);if(!record)return fail('Voce non trovata.');
      stores.movements.getAll().onsuccess=e=>{
        const mine=e.target.result.filter(m=>m.type==='credit'&&record.moves.includes(m.id)),delta=new Map();
        for(const m of mine)delta.set(m.accountId,toCents((delta.get(m.accountId)||0)+(m.direction==='in'?-m.amount:m.amount)));
        stores.accounts.getAll().onsuccess=e=>{
          for(const [accountId,change] of delta){
            const a=e.target.result.find(x=>x.id===accountId);if(!a)continue;
            const balance=toCents(Number(a.balance||0)+change);
            if(balance<0)return fail('Il saldo non basta per annullare: allinea prima il conto.');
            stores.accounts.put({...a,balance});
          }
          for(const m of mine)stores.movements.delete(m.id);
          save(list.filter(c=>c.id!==id));
        };
      };
    });
  }

  // Goal deposit: balances, movement and goal progress succeed or fail together.
  async function contributeGoal(input){
    const sum=Math.round(Number(input?.amount)*100)/100,gid=Number(input?.goalId),fromId=Number(input?.accountId),
      toId=input?.toAccountId?Number(input.toAccountId):null;
    if(!Number.isFinite(sum)||sum<=0||!Number.isInteger(gid)||!Number.isInteger(fromId)||fromId===toId||
      !/^\d{4}-\d{2}-\d{2}$/.test(String(input.date)))throw Error('Controlla importo e conti.');
    const db=await open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['accounts','goals','movements'],'readwrite'),accounts=tx.objectStore('accounts'),
        goals=tx.objectStore('goals'),movements=tx.objectStore('movements');
      let fault=null,done=false;const fail=msg=>{fault=Error(msg);tx.abort()};
      tx.oncomplete=()=>resolve({completed:done});
      tx.onabort=()=>reject(fault||tx.error||Error('Accantonamento annullato senza modifiche.'));
      goals.get(gid).onsuccess=e=>{
        const goal=e.target.result;if(!goal)return fail('Obiettivo non trovato.');
        accounts.get(fromId).onsuccess=e=>{
          const from=e.target.result;
          if(!from||from.archived||Number(from.balance||0)+0.000001<sum)return fail('Saldo insufficiente sul conto di partenza.');
          const finish=to=>{
            const current=Math.round((Number(goal.current||0)+sum)*100)/100;
            done=Number(goal.target||0)>0&&current>=Number(goal.target);
            const moved=Math.round((Number(input.movedBefore||0)+(to?sum:0))*100)/100;
            goals.put({...goal,current,movedAmount:moved,completed:done});
            if(!to)return;
            accounts.put({...from,balance:Math.round((Number(from.balance||0)-sum)*100)/100});
            accounts.put({...to,balance:Math.round((Number(to.balance||0)+sum)*100)/100});
            movements.add({type:'transfer',date:input.date,title:'Accantonamento '+goal.name,amount:sum,
              accountId:from.id,toAccountId:to.id,category:'Accantonamento',goalId:goal.id});
          };
          if(toId==null)return finish(null);
          accounts.get(toId).onsuccess=e=>{
            const to=e.target.result;if(!to||to.archived)return fail('Conto di destinazione non disponibile.');
            finish(to);
          };
        };
      };
    });
  }
  // Editing a wallet and its balance correction are one operation.
  async function saveAccount(account,date){
    const next=Math.round(Number(account?.balance)*100)/100;
    if(!Number.isInteger(Number(account?.id))||!Number.isFinite(next))throw Error('Controlla il saldo.');
    const db=await open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['accounts','movements'],'readwrite'),accounts=tx.objectStore('accounts');
      tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error||Error('Modifica annullata.'));
      accounts.get(Number(account.id)).onsuccess=e=>{
        const previous=Number(e.target.result?.balance||0),diff=Math.round((next-previous)*100)/100;
        accounts.put({...account,balance:next});
        if(diff)tx.objectStore('movements').add({type:'adjustment',date,title:'Rettifica '+account.name,amount:diff,
          accountId:account.id,category:'Rettifica',note:'Saldo precedente '+previous.toFixed(2)+' €'});
      };
    });
  }

  // Monetary corrections are deliberately limited to entries created by the
  // new atomic quick-entry flow. Imported history may contain reconciliations.
  function editableMovement(m,projects=[],all=[]){
    if(!m||m.quickEntry!==true||!['expense','income','transfer'].includes(m.type))return false;
    if(m.commitmentId!=null||m.liabilityId!=null||m.weddingProjectId||m.salaryGuide||m.expectedIncomeId!=null||m.goalId!=null)return false;
    if(projects.some(p=>(p.suppliers||[]).some(s=>(s.installments||[]).some(i=>(i.paymentMovementIds||[]).some(id=>Number(id)===Number(m.id))))))return false;
    // A later balance reconciliation supersedes older monetary history.
    const accounts=[Number(m.accountId),Number(m.toAccountId)].filter(x=>x>0);
    return !all.some(x=>x.type==='adjustment'&&accounts.includes(Number(x.accountId))&&Number(x.id)>Number(m.id));
  }
  async function reviseQuickMovement(id,changes=null){
    id=Number(id);if(!Number.isInteger(id)||id<=0)throw Error('Movimento non valido.');
    const db=await open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['accounts','budgets','movements','settings','weddingProjects'],'readwrite');
      const accounts=tx.objectStore('accounts'),budgets=tx.objectStore('budgets'),movements=tx.objectStore('movements');
      let fault=null;
      const fail=msg=>{fault=Error(msg);tx.abort()};
      const round=n=>Math.round(Number(n)*100)/100;
      tx.oncomplete=()=>resolve();tx.onabort=()=>reject(fault||tx.error||Error('Correzione annullata.'));
      movements.getAll().onsuccess=e=>{
        const all=e.target.result,m=all.find(x=>Number(x.id)===id);
        tx.objectStore('weddingProjects').getAll().onsuccess=e=>{
          if(!editableMovement(m,e.target.result,all))return fail('Movimento collegato, storico o già riconciliato: correggilo dalla funzione originale.');
          tx.objectStore('settings').getAll().onsuccess=e=>{
            const settings=e.target.result,cycle=FinanceEngine.cycleStart(settings,new Date());
            if(m.budgetId!=null&&m.budgetCycle!==cycle)return fail('Il budget di questa spesa appartiene a un ciclo chiuso.');
            const n=changes?{...m,amount:round(changes.amount),accountId:Number(changes.accountId),title:String(changes.title||m.title).trim(),date:String(changes.date||m.date)}:null;
            if(n){
              if(!Number.isFinite(n.amount)||n.amount<=0||!/^\d{4}-\d{2}-\d{2}$/.test(n.date)||n.date>FinanceEngine.iso(new Date()))return fail('Controlla importo e data.');
              if(m.type==='expense'){n.budgetId=changes.budgetId==null?null:Number(changes.budgetId);n.category=String(changes.category||'Da classificare');n.budgetCycle=cycle}
              if(m.type==='transfer')n.toAccountId=Number(changes.toAccountId);
              if(n.budgetId!=null&&FinanceEngine.cycleStart(settings,FinanceEngine.parse(n.date))!==cycle)return fail('Scegli una data nel ciclo di budget corrente.');
              if(n.type==='transfer'&&n.accountId===n.toAccountId)return fail('Scegli due conti differenti.');
            }
            accounts.getAll().onsuccess=e=>{
              const list=e.target.result,map=new Map(list.map(a=>[Number(a.id),a])),delta=new Map();
              function apply(x,sign){
                const add=(a,v)=>delta.set(Number(a),round((delta.get(Number(a))||0)+v));
                add(x.accountId,sign*(x.type==='income'?x.amount:-x.amount));
                if(x.type==='transfer')add(x.toAccountId,sign*x.amount);
              }
              apply(m,-1);if(n)apply(n,1);
              for(const [aid,d] of delta){const a=map.get(aid);if(!a||a.archived||!Number.isFinite(d)||round(Number(a.balance||0)+d)<0)return fail('Saldo insufficiente o portafoglio non disponibile per la correzione.')}
              budgets.getAll().onsuccess=e=>{
                const bs=new Map(e.target.result.map(b=>[Number(b.id),b])),bd=new Map();
                if(m.budgetId!=null)bd.set(Number(m.budgetId),-Number(m.amount));
                if(n?.budgetId!=null)bd.set(Number(n.budgetId),(bd.get(Number(n.budgetId))||0)+n.amount);
                for(const [bid,d] of bd){const b=bs.get(bid);if(!b||b.archived||round(Number(b.spent||0)+d)<0)return fail('Budget non disponibile o già rettificato.')}
                if(n?.budgetId!=null)n.category=bs.get(Number(n.budgetId)).name;
                for(const [aid,d] of delta){const a=map.get(aid);accounts.put({...a,balance:round(Number(a.balance||0)+d)})}
                for(const [bid,d] of bd){const b=bs.get(bid);budgets.put({...b,spent:round(Number(b.spent||0)+d)})}
                if(n)movements.put(n);else movements.delete(id);
              };
            };
          };
        };
      };
    });
  }

  async function classifyMovement(id,title,budgetId,category){
    const db=await open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['budgets','movements','settings','weddingProjects'],'readwrite'),moves=tx.objectStore('movements'),budgets=tx.objectStore('budgets');
      let fault;const fail=msg=>{fault=Error(msg);tx.abort()};
      tx.oncomplete=()=>resolve();tx.onabort=()=>reject(fault||tx.error||Error('Classificazione annullata.'));
      moves.get(Number(id)).onsuccess=e=>{
        const m=e.target.result;
        if(!m||m.type!=='expense'||m.commitmentId!=null||m.liabilityId!=null||m.weddingProjectId||m.goalId!=null)return fail('Movimento non classificabile.');
        tx.objectStore('weddingProjects').getAll().onsuccess=e=>{
          if(e.target.result.some(p=>(p.suppliers||[]).some(s=>(s.installments||[]).some(i=>(i.paymentMovementIds||[]).some(x=>Number(x)===Number(m.id))))))return fail('Movimento collegato al matrimonio.');
          tx.objectStore('settings').getAll().onsuccess=e=>{
            const settings=e.target.result,cycle=FinanceEngine.cycleStart(settings,new Date());
            if(!FinanceEngine.parse(m.date)||FinanceEngine.cycleStart(settings,FinanceEngine.parse(m.date))!==cycle)return fail('Il movimento appartiene a un ciclo chiuso.');
            budgets.getAll().onsuccess=e=>{
              const list=e.target.result,old=list.find(b=>Number(b.id)===Number(m.budgetId)),next=budgetId==null?null:list.find(b=>Number(b.id)===Number(budgetId));
              if(budgetId!=null&&(!next||next.archived))return fail('Categoria non disponibile.');
              if(m.budgetId!=null&&(!old||old.archived))return fail('Budget precedente non disponibile.');
              const sum=Number(m.amount||0),round=n=>Math.round(n*100)/100;
              if(old&&old.id!==next?.id){if(Number(old.spent||0)+.005<sum)return fail('Budget precedente già rettificato.');budgets.put({...old,spent:round(Number(old.spent||0)-sum)})}
              if(next&&next.id!==old?.id)budgets.put({...next,spent:round(Number(next.spent||0)+sum)});
              moves.put({...m,title:String(title||m.title).trim(),budgetId:next?.id??null,category:next?.name||String(category||'Da classificare'),budgetCycle:cycle});
            };
          };
        };
      };
    });
  }

  // Private incremental patches never write balances or the movement ledger.
  function prepareIncremental(snapshot,patch){
    if(patch?.kind!=='finanze-incremental-update'||patch.version!==1||
      typeof patch.patchId!=='string'||!/^[a-zA-Z0-9._-]{1,100}$/.test(patch.patchId)||
      !Array.isArray(patch.operations)||!patch.operations.length||patch.operations.length>100)
      throw Error('Formato aggiornamento non riconosciuto.');
    const settings=snapshot.settings||[],projects=snapshot.weddingProjects||[];
    const get=(k,d)=>settings.find(x=>x.key===k)?.value??d;
    const applied=get('incrementalPatchIds',[]);
    if(!Array.isArray(applied))throw Error('Registro aggiornamenti non valido.');
    if(applied.includes(patch.patchId))return{skipped:true,rows:[],writes:[]};
    const map=FinanceEngine.salaryForecastMap(snapshot),writes=[],rows=[],keys=new Set();
    const finite=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=10000000&&Math.abs(n*100-Math.round(n*100))<.00001;
    const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&FinanceEngine.parse(v)&&FinanceEngine.iso(FinanceEngine.parse(v))===v;
    const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
    const same=(a,b)=>a===b;
    const check=(v,allowed)=>{if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!allowed.includes(k)))throw Error('Campi non consentiti nell’aggiornamento.')};
    let salaryChanged=false;
    for(const o of patch.operations){
      if(o?.type==='salary'){
        check(o,['type','month','expected','amount']);
        if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(o.month)||!finite(o.amount)||!own(o,'expected'))throw Error('Previsione stipendio non valida.');
        const key='salary:'+o.month,current=own(map,o.month)?map[o.month]:null;
        if(keys.has(key)||!same(current,o.expected))throw Error('Previsione '+o.month+' modificata: serve un aggiornamento nuovo.');
        keys.add(key);map[o.month]=o.amount;salaryChanged=true;
        rows.push({label:'Stipendio '+o.month,before:current,after:o.amount});
      }else if(o?.type==='commitment'){
        check(o,['type','id','expected','changes']);
        const key='commitment:'+o.id,item=(snapshot.commitments||[]).find(x=>Number(x.id)===o.id);
        if(!Number.isInteger(o.id)||keys.has(key)||!item||item.archived||item.active===false||item.paidDate||item.liabilityId!=null||item.liabilityKey)throw Error('Scadenza non modificabile: '+o.id);
        check(o.changes,['amount','dueDate','recurrenceEnd','estimated','active']);
        check(o.expected,['amount','dueDate','recurrenceEnd','estimated','active','name']);
        if(!own(o.expected,'amount')||!own(o.expected,'dueDate')||!own(o.expected,'name')||!Object.keys(o.changes).length||
          Object.keys(o.changes).some(k=>!own(o.expected,k))||Object.keys(o.expected).some(k=>!same(item[k]??null,o.expected[k])))throw Error('Scadenza '+item.name+' cambiata: aggiornamento non applicato.');
        const n={...item,...o.changes};
        if(n.active===false){
          if((snapshot.commitments||[]).some(x=>x.id!==item.id&&!x.archived&&x.active!==false&&!x.paidDate&&FinanceEngine.norm(x.name)===FinanceEngine.norm(item.name)))throw Error('Esistono altre scadenze attive con lo stesso nome. Verifica prima il piano.');
          n.recurrenceStopped=true;
        }
        if(!finite(n.amount)||n.amount<=0||!date(n.dueDate)||(n.recurrenceEnd!=null&&(!date(n.recurrenceEnd)||n.recurrenceEnd<n.dueDate))||
          (own(o.changes,'active')&&o.changes.active!==false)||(own(o.changes,'estimated')&&typeof o.changes.estimated!=='boolean'))throw Error('Modifica scadenza non valida.');
        keys.add(key);writes.push({store:'commitments',value:n});
        rows.push({label:item.name,before:item,after:n});
      }else if(o?.type==='addCommitment'){
        check(o,['type','name','amount','dueDate','cadence','accountId','recurrenceEnd','estimated']);
        const name=typeof o.name==='string'?o.name.trim():'',key='new:'+FinanceEngine.norm(name);
        const cadence=o.cadence||'Una tantum';
        if(!name||name.length>120||keys.has(key)||!finite(o.amount)||o.amount<=0||!date(o.dueDate)||
          !['Una tantum','Settimanale','Ogni 14 giorni','Ogni 21 giorni','Mensile'].includes(cadence)||
          (o.recurrenceEnd!=null&&(!date(o.recurrenceEnd)||o.recurrenceEnd<o.dueDate))||
          (o.estimated!=null&&typeof o.estimated!=='boolean')||
          (o.accountId!=null&&(!Number.isInteger(o.accountId)||!(snapshot.accounts||[]).some(a=>a.id===o.accountId&&!a.archived&&!a.protected))))throw Error('Nuova scadenza non valida.');
        if((snapshot.commitments||[]).some(x=>!x.archived&&FinanceEngine.norm(x.name)===FinanceEngine.norm(name)&&(x.dueDate===o.dueDate||x.active!==false&&!x.paidDate)))throw Error('Esiste già una scadenza simile: '+name);
        const value={name,amount:o.amount,dueDate:o.dueDate,cadence,accountId:o.accountId??null,recurrenceEnd:o.recurrenceEnd??null,estimated:!!o.estimated,active:true,recurring:cadence!=='Una tantum'};
        keys.add(key);writes.push({store:'commitments',value,add:true});rows.push({label:name,before:null,after:value});
      }else if(o?.type==='archiveExpectedIncome'){
        check(o,['type','id','expected']);
        check(o.expected,['name','amount','status']);
        const key='income:'+o.id,item=(snapshot.expectedIncomes||[]).find(x=>Number(x.id)===o.id);
        if(!Number.isInteger(o.id)||keys.has(key)||!item||item.archived||item.status==='received'||!['name','amount','status'].every(k=>own(o.expected,k)&&same(item[k]??null,o.expected[k])))throw Error('Entrata attesa cambiata: '+o.id);
        keys.add(key);writes.push({store:'expectedIncomes',value:{...item,archived:true}});
        rows.push({label:item.name,before:item,after:{...item,archived:true}});
      }else throw Error('Operazione non supportata.');
    }
    if(salaryChanged){
      writes.push({store:'settings',value:{key:'salaryForecastByMonth',value:map}});
      const p=projects.find(x=>x.id==='wedding-main');
      if(p)writes.push({store:'weddingProjects',value:{...p,forecast:{...(p.forecast||{}),incomes:map}}});
    }
    writes.push({store:'settings',value:{key:'incrementalPatchIds',value:[...applied,patch.patchId]}});
    return{skipped:false,rows,writes};
  }
  async function applyIncremental(patch){
    const db=await open(),stores=['settings','weddingProjects','commitments','expectedIncomes','accounts'];
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(stores,'readwrite'),snapshot={};let remaining=stores.length,prepared,fault;
      tx.oncomplete=()=>resolve({skipped:prepared.skipped,rows:prepared.rows});
      tx.onabort=()=>reject(fault||tx.error||Error('Aggiornamento annullato senza modifiche.'));
      for(const store of stores){
        const req=tx.objectStore(store).getAll();
        req.onsuccess=()=>{
          snapshot[store]=req.result||[];
          if(--remaining)return;
          try{prepared=prepareIncremental(snapshot,patch);for(const w of prepared.writes){const store=tx.objectStore(w.store);if(w.add)store.add(w.value);else store.put(w.value)}}
          catch(err){fault=err;tx.abort()}
        };
      }
    });
  }

  // Undo only new linked payments whose affected records still match the
  // post-payment state. Never reconstruct undocumented historical payments.
  function sameRecord(a,b){
    const normalize=v=>v&&typeof v==='object'?(Array.isArray(v)?v.map(normalize):Object.fromEntries(Object.keys(v).sort().filter(k=>v[k]!==undefined).map(k=>[k,normalize(v[k])]))):v;
    return JSON.stringify(normalize(a))===JSON.stringify(normalize(b));
  }
  function prepareLinkedUndo(snapshot,id){
    const all=snapshot.movements||[],m=all.find(x=>Number(x.id)===Number(id)),u=m?.linkedUndo;
    const fail=msg=>{throw Error(msg)};
    if(!u||u.version!==1||m.type!=='expense'||!Number.isFinite(Number(m.amount))||Number(m.amount)<=0||m.budgetId!=null)fail('Registrazione storica o non reversibile.');
    const a=(snapshot.accounts||[]).find(x=>Number(x.id)===Number(m.accountId));
    if(!a||a.archived||!Number.isFinite(Number(a.balance)))fail('Portafoglio non disponibile.');
    if(all.some(x=>x.type==='adjustment'&&Number(x.id)>Number(m.id)&&Number(x.accountId)===Number(m.accountId)))fail('Il saldo è stato rettificato dopo il pagamento.');
    const refs=(snapshot.weddingProjects||[]).flatMap(p=>(p.suppliers||[]).flatMap(s=>(s.installments||[]).filter(i=>(i.paymentMovementIds||[]).some(x=>Number(x)===Number(m.id))).map(i=>({p,s,i}))));
    const writes=[],deletes=[];
    if(u.kind==='commitment'){
      const items=snapshot.commitments||[],current=items.find(c=>Number(c.id)===Number(m.commitmentId));
      if(refs.length||!current||!sameRecord(current,u.after)||Number(u.before?.id)!==Number(m.commitmentId)||!current.paidDate||current.active!==false||Number(current.paidAmount)!==Number(m.amount))fail('La scadenza è stata modificata o collegata altrove.');
      const belongs=x=>u.liabilityBefore?Number(x.liabilityId)===Number(u.liabilityBefore.id)||!!(u.liabilityBefore.scheduleKey&&x.liabilityKey===u.liabilityBefore.scheduleKey):FinanceEngine.norm(x.name)===FinanceEngine.norm(current.name);
      if(items.some(x=>x.id!==current.id&&belongs(x)&&x.dueDate>current.dueDate&&x.paidDate))fail('È stata registrata una rata successiva: annulla prima quella.');
      if(u.liabilityBefore){
        const l=(snapshot.liabilities||[]).find(x=>Number(x.id)===Number(u.liabilityBefore.id));
        if(!l||!sameRecord(l,u.liabilityAfter))fail('Il finanziamento è cambiato dopo il pagamento.');
        writes.push({store:'liabilities',value:u.liabilityBefore});
      }
      if(u.successor){
        const found=items.filter(x=>x.generatedFromCommitmentId===current.id);
        if(found.length!==1)fail('La scadenza successiva è stata modificata.');
        const {id:nextId,...rest}=found[0];
        if(!sameRecord(rest,u.successor)||all.some(x=>Number(x.commitmentId)===Number(nextId)))fail('La scadenza successiva è già stata modificata o pagata.');
        deletes.push({store:'commitments',key:nextId});
      }
      writes.push({store:'commitments',value:u.before});
    }else if(u.kind==='wedding'){
      if(refs.length!==1||!u.before)fail('Il collegamento con il fornitore è cambiato.');
      const {p,s,i}=refs[0];
      if(p.id!==m.weddingProjectId||s.id!==m.weddingSupplierId||i.id!==m.weddingInstallmentId)fail('Il collegamento con il fornitore è cambiato.');
      const after={...u.before,paidByMe:Math.round((Number(u.before.paidByMe||0)+Number(m.amount))*100)/100,paidDate:m.date,paymentMovementIds:[...(u.before.paymentMovementIds||[]),m.id]};
      if(!sameRecord(i,after))fail('L’acconto è stato modificato: annulla prima eventuali pagamenti successivi.');
      writes.push({store:'weddingProjects',value:{...p,suppliers:p.suppliers.map(x=>x.id===s.id?{...x,installments:x.installments.map(j=>j.id===i.id?u.before:j)}:x)}});
    }else fail('Operazione non supportata.');
    writes.push({store:'accounts',value:{...a,balance:Math.round((Number(a.balance)+Number(m.amount))*100)/100}});
    deletes.push({store:'movements',key:m.id});
    return{writes,deletes};
  }
  async function undoLinkedPayment(id){
    if(!Number.isInteger(Number(id))||Number(id)<=0)throw Error('Movimento non valido.');
    const db=await open(),stores=['accounts','commitments','liabilities','movements','weddingProjects'];
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(stores,'readwrite'),snapshot={};let remaining=stores.length,fault;
      tx.oncomplete=()=>resolve();tx.onabort=()=>reject(fault||tx.error||Error('Annullamento non riuscito.'));
      for(const store of stores){
        const req=tx.objectStore(store).getAll();req.onsuccess=()=>{
          snapshot[store]=req.result||[];if(--remaining)return;
          try{const p=prepareLinkedUndo(snapshot,id);for(const w of p.writes)tx.objectStore(w.store).put(w.value);for(const d of p.deletes)tx.objectStore(d.store).delete(d.key)}
          catch(err){fault=err;tx.abort()}
        };
      }
    });
  }

  return{S,addCredit,returnCredit,removeCredit,open,getAll,get,put,add,remove,clear,clearAll,exportAll,importAll,replacePlanningStores,receiveExpectedIncome,recordSalary,contributeGoal,saveAccount,payScheduledCommitment,recordWeddingPayment,applyWeddingAdjustment,applyUnifiedReconciliation,setSalaryForecast,recordMovement,recordTransfer,editableMovement,reviseQuickMovement,classifyMovement,prepareIncremental,applyIncremental,prepareLinkedUndo,undoLinkedPayment};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=FinanceDB;
