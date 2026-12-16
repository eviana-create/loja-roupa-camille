import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { addDoc, collection, serverTimestamp } from "firebase/firestore";
import { db } from "../firebase/firebaseConfig";
import { useCarrinho } from "../context/CarrinhoContext";
import "./Checkout.css";

function formatarPreco(valor) {
  return `R$ ${Number(valor || 0).toFixed(2).replace(".", ",")}`;
}

function formatarCEP(valor) {
  const apenasNumeros = String(valor || "").replace(/\D/g, "");
  if (apenasNumeros.length <= 5) return apenasNumeros;
  return `${apenasNumeros.slice(0, 5)}-${apenasNumeros.slice(5, 8)}`;
}

function normalizarWhatsApp(valor) {
  const apenasNumeros = String(valor || "").replace(/\D/g, "");
  if ((apenasNumeros.length === 12 || apenasNumeros.length === 13) && apenasNumeros.startsWith("55")) {
    return apenasNumeros.slice(2);
  }
  return apenasNumeros;
}

function validarItensCarrinho(itens) {
  if (!Array.isArray(itens) || itens.length === 0) {
    throw new Error("Seu carrinho está vazio.");
  }

  for (const item of itens) {
    const preco = Number(item?.preco);
    const quantidade = Number(item?.quantidade);

    if (!item?.id || !item?.produtoId) {
      throw new Error("Existe um produto inválido no carrinho.");
    }
    if (!item?.nome?.trim()) {
      throw new Error("Existe um produto sem nome no carrinho.");
    }
    if (!item?.tamanho?.trim()) {
      throw new Error("Existe um produto sem tamanho selecionado.");
    }
    if (!item?.cor?.trim()) {
      throw new Error("Existe um produto sem cor selecionada.");
    }
    if (!Number.isFinite(preco) || preco < 0) {
      throw new Error("Existe um produto com preço inválido no carrinho.");
    }
    if (!Number.isInteger(quantidade) || quantidade <= 0) {
      throw new Error("Existe um produto com quantidade inválida no carrinho.");
    }
  }
}

function calcularSubtotalSeguro(itens) {
  return itens.reduce((total, item) => {
    return total + Number(item.preco) * Number(item.quantidade);
  }, 0);
}

function Checkout() {
  const navigate = useNavigate();
  const { itens, subtotal, limparCarrinho } = useCarrinho();

  const [formaEntrega, setFormaEntrega] = useState("entrega");
  const [pagamento, setPagamento] = useState("pix");
  const [buscandoCep, setBuscandoCep] = useState(false);
  const [mensagemCep, setMensagemCep] = useState("");
  const [finalizandoPedido, setFinalizandoPedido] = useState(false);
  const envioEmAndamento = useRef(false);

  const [dados, setDados] = useState({
    nome: "",
    whatsapp: "",
    email: "",
    cep: "",
    rua: "",
    numero: "",
    complemento: "",
    bairro: "",
    cidade: "",
    estado: "",
  });

  const atualizarCampo = (campo, valor) => {
    setDados((dadosAtuais) => ({ ...dadosAtuais, [campo]: valor }));
  };

  const buscarCEP = async (cepDigitado) => {
    const cep = cepDigitado.replace(/\D/g, "");
    if (cep.length !== 8) {
      setMensagemCep("");
      return;
    }

    setBuscandoCep(true);
    setMensagemCep("");

    try {
      const resposta = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
      if (!resposta.ok) throw new Error("Erro ao consultar CEP.");

      const endereco = await resposta.json();
      if (endereco.erro) {
        setMensagemCep("CEP não encontrado.");
        setDados((dadosAtuais) => ({
          ...dadosAtuais,
          rua: "",
          bairro: "",
          cidade: "",
          estado: "",
        }));
        return;
      }

      setDados((dadosAtuais) => ({
        ...dadosAtuais,
        rua: endereco.logradouro || "",
        bairro: endereco.bairro || "",
        cidade: endereco.localidade || "",
        estado: endereco.uf || "",
      }));

      setMensagemCep("Endereço encontrado.");
    } catch (erro) {
      console.error("Erro ao consultar CEP:", erro);
      setMensagemCep("Não foi possível consultar o CEP. Preencha o endereço manualmente.");
    } finally {
      setBuscandoCep(false);
    }
  };

  const alterarCEP = (valor) => {
    const cepFormatado = formatarCEP(valor);
    atualizarCampo("cep", cepFormatado);
    const cepNumeros = cepFormatado.replace(/\D/g, "");

    if (cepNumeros.length === 8) {
      buscarCEP(cepFormatado);
    } else {
      setMensagemCep("");
    }
  };

  const validarFormulario = () => {
    if (itens.length === 0) {
      alert("Seu carrinho está vazio.");
      navigate("/loja");
      return false;
    }

    try {
      validarItensCarrinho(itens);
    } catch (erro) {
      alert(erro.message);
      return false;
    }

    const nome = dados.nome.trim();
    const whatsapp = normalizarWhatsApp(dados.whatsapp);
    const email = dados.email.trim();

    if (nome.length < 3) {
      alert("Informe seu nome completo.");
      return false;
    }
    if (nome.length > 100) {
      alert("O nome informado é muito longo.");
      return false;
    }
    if (whatsapp.length !== 10 && whatsapp.length !== 11) {
      alert("Informe um WhatsApp válido com DDD.");
      return false;
    }
    if (email.length > 150) {
      alert("O e-mail informado é muito longo.");
      return false;
    }
    if (!['pix', 'dinheiro'].includes(pagamento)) {
      alert("Forma de pagamento inválida.");
      return false;
    }
    if (!['entrega', 'retirada'].includes(formaEntrega)) {
      alert("Forma de entrega inválida.");
      return false;
    }
    if (pagamento === "dinheiro" && formaEntrega !== "retirada") {
      alert("O pagamento em dinheiro está disponível somente para retirada presencial.");
      setFormaEntrega("retirada");
      return false;
    }

    if (formaEntrega === "entrega") {
      if (buscandoCep) {
        alert("Aguarde a consulta do CEP terminar antes de finalizar o pedido.");
        return false;
      }

      if (dados.cep.replace(/\D/g, "").length !== 8) {
        alert("Informe um CEP válido com 8 dígitos.");
        return false;
      }
      if (!dados.rua.trim()) {
        alert("Informe a rua.");
        return false;
      }
      if (!dados.numero.trim()) {
        alert("Informe o número.");
        return false;
      }
      if (!dados.bairro.trim()) {
        alert("Informe o bairro.");
        return false;
      }
      if (!dados.cidade.trim()) {
        alert("Informe a cidade.");
        return false;
      }
      if (dados.estado.trim().length !== 2) {
        alert("Informe o estado usando a sigla, como SP.");
        return false;
      }
    }

    return true;
  };

  const finalizarPedido = async (e) => {
    e.preventDefault();

    if (envioEmAndamento.current) return;
    if (!validarFormulario()) return;

    envioEmAndamento.current = true;
    setFinalizandoPedido(true);

    try {
      validarItensCarrinho(itens);

      const subtotalCalculado = calcularSubtotalSeguro(itens);
      const subtotalArredondado = Math.round((subtotalCalculado + Number.EPSILON) * 100) / 100;
      const subtotalContexto = Number(subtotal);

      if (Number.isFinite(subtotalContexto) && Math.abs(subtotalContexto - subtotalArredondado) > 0.01) {
        console.warn("Subtotal do contexto divergente. O checkout usará o subtotal recalculado.");
      }

      const numeroPedido = `DVF-${Date.now().toString().slice(-8)}`;
      const whatsappNormalizado = normalizarWhatsApp(dados.whatsapp);

      const pedido = {
        numeroPedido,
        cliente: {
          nome: dados.nome.trim(),
          whatsapp: whatsappNormalizado,
          email: dados.email.trim().toLowerCase(),
        },
        entrega: {
          forma: formaEntrega,
          cep: formaEntrega === "entrega" ? formatarCEP(dados.cep) : "",
          rua: formaEntrega === "entrega" ? dados.rua.trim() : "",
          numero: formaEntrega === "entrega" ? dados.numero.trim() : "",
          complemento: formaEntrega === "entrega" ? dados.complemento.trim() : "",
          bairro: formaEntrega === "entrega" ? dados.bairro.trim() : "",
          cidade: formaEntrega === "entrega" ? dados.cidade.trim() : "",
          estado: formaEntrega === "entrega" ? dados.estado.trim().toUpperCase() : "",
        },
        pagamento,
        itens: itens.map((item) => {
          const preco = Number(item.preco);
          const quantidade = Number(item.quantidade);
          const subtotalItem = Math.round((preco * quantidade + Number.EPSILON) * 100) / 100;

          return {
            id: item.id,
            produtoId: item.produtoId,
            nome: item.nome.trim(),
            imagem: item.imagem || "",
            tamanho: item.tamanho.trim(),
            cor: item.cor.trim(),
            quantidade,
            preco,
            subtotal: subtotalItem,
          };
        }),
        subtotal: subtotalArredondado,
        total: subtotalArredondado,
        status: "aguardando_pagamento",
        criadoEm: serverTimestamp(),
      };

      await addDoc(collection(db, "pedidos"), pedido);

      limparCarrinho();

      navigate("/pedido-confirmado", {
        state: {
          numeroPedido,
          itens,
          subtotal: subtotalArredondado,
          formaEntrega,
          pagamento,
          dados: {
            ...dados,
            whatsapp: whatsappNormalizado,
          },
        },
      });
    } catch (erro) {
      console.error("Erro ao salvar pedido:", erro);
      alert(erro.message || "Não foi possível registrar seu pedido. Tente novamente.");
    } finally {
      envioEmAndamento.current = false;
      setFinalizandoPedido(false);
    }
  };

  if (itens.length === 0) {
    return (
      <main className="checkout-page">
        <section className="checkout-vazio">
          <span className="checkout-label">CHECKOUT</span>
          <h1>Seu carrinho está vazio.</h1>
          <p>Adicione produtos antes de continuar para o checkout.</p>
          <button type="button" onClick={() => navigate("/loja")}>VOLTAR PARA A LOJA</button>
        </section>
      </main>
    );
  }

  return (
    <main className="checkout-page">
      <div className="checkout-header">
        <button type="button" className="checkout-voltar" onClick={() => navigate("/carrinho")} disabled={finalizandoPedido}>
          ← Voltar para o carrinho
        </button>
        <span className="checkout-label">FINALIZAÇÃO</span>
        <h1>Finalize sua compra.</h1>
        <p>Preencha seus dados para concluir seu pedido.</p>
      </div>

      <form className="checkout-container" onSubmit={finalizarPedido}>
        <div className="checkout-form">
          <section className="checkout-section">
            <div className="checkout-section-header">
              <span>01</span>
              <div>
                <h2>Seus dados</h2>
                <p>Precisamos dessas informações para entrar em contato com você.</p>
              </div>
            </div>

            <div className="checkout-grid">
              <label className="checkout-campo campo-completo">
                <span>Nome completo</span>
                <input type="text" value={dados.nome} onChange={(e) => atualizarCampo("nome", e.target.value)} placeholder="Seu nome completo" autoComplete="name" maxLength={100} required disabled={finalizandoPedido} />
              </label>
              <label className="checkout-campo">
                <span>WhatsApp</span>
                <input type="tel" value={dados.whatsapp} onChange={(e) => atualizarCampo("whatsapp", e.target.value)} placeholder="(11) 99999-9999" inputMode="tel" autoComplete="tel" maxLength={20} required disabled={finalizandoPedido} />
              </label>
              <label className="checkout-campo">
                <span>E-mail</span>
                <input type="email" value={dados.email} onChange={(e) => atualizarCampo("email", e.target.value)} placeholder="seu@email.com" autoComplete="email" maxLength={150} disabled={finalizandoPedido} />
              </label>
            </div>
          </section>

          <section className="checkout-section">
            <div className="checkout-section-header">
              <span>02</span>
              <div>
                <h2>Entrega</h2>
                <p>Escolha como deseja receber seu pedido.</p>
              </div>
            </div>

            <div className="checkout-opcoes">
              <button type="button" disabled={pagamento === "dinheiro" || finalizandoPedido} className={formaEntrega === "entrega" ? "checkout-opcao ativo" : pagamento === "dinheiro" ? "checkout-opcao desabilitado" : "checkout-opcao"} onClick={() => { if (pagamento !== "dinheiro") setFormaEntrega("entrega"); }}>
                <strong>Entrega</strong>
                <span>{pagamento === "dinheiro" ? "Indisponível para pagamento em dinheiro." : "Receba no endereço informado."}</span>
              </button>
              <button type="button" className={formaEntrega === "retirada" ? "checkout-opcao ativo" : "checkout-opcao"} onClick={() => setFormaEntrega("retirada")} disabled={finalizandoPedido}>
                <strong>Retirada</strong>
                <span>{pagamento === "dinheiro" ? "Retirada presencial mediante pagamento." : "Retire seu pedido em local combinado."}</span>
              </button>
            </div>

            {formaEntrega === "entrega" && (
              <div className="checkout-grid">
                <label className="checkout-campo">
                  <span>CEP</span>
                  <input type="text" inputMode="numeric" maxLength={9} value={dados.cep} onChange={(e) => alterarCEP(e.target.value)} placeholder="00000-000" autoComplete="postal-code" required disabled={finalizandoPedido} />
                  {buscandoCep && <small className="cep-status">Buscando endereço...</small>}
                  {!buscandoCep && mensagemCep && <small className={mensagemCep === "Endereço encontrado." ? "cep-status sucesso" : "cep-status erro"}>{mensagemCep}</small>}
                </label>
                <label className="checkout-campo campo-completo">
                  <span>Rua</span>
                  <input type="text" value={dados.rua} onChange={(e) => atualizarCampo("rua", e.target.value)} placeholder="Nome da rua" autoComplete="street-address" maxLength={150} required disabled={finalizandoPedido} />
                </label>
                <label className="checkout-campo">
                  <span>Número</span>
                  <input type="text" value={dados.numero} onChange={(e) => atualizarCampo("numero", e.target.value)} placeholder="123" maxLength={20} required disabled={finalizandoPedido} />
                </label>
                <label className="checkout-campo">
                  <span>Complemento</span>
                  <input type="text" value={dados.complemento} onChange={(e) => atualizarCampo("complemento", e.target.value)} placeholder="Apto, bloco..." maxLength={100} disabled={finalizandoPedido} />
                </label>
                <label className="checkout-campo">
                  <span>Bairro</span>
                  <input type="text" value={dados.bairro} onChange={(e) => atualizarCampo("bairro", e.target.value)} placeholder="Seu bairro" autoComplete="address-level3" maxLength={100} required disabled={finalizandoPedido} />
                </label>
                <label className="checkout-campo">
                  <span>Cidade</span>
                  <input type="text" value={dados.cidade} onChange={(e) => atualizarCampo("cidade", e.target.value)} placeholder="Sua cidade" autoComplete="address-level2" maxLength={100} required disabled={finalizandoPedido} />
                </label>
                <label className="checkout-campo">
                  <span>Estado</span>
                  <input type="text" value={dados.estado} onChange={(e) => atualizarCampo("estado", e.target.value.toUpperCase())} placeholder="SP" maxLength={2} autoComplete="address-level1" required disabled={finalizandoPedido} />
                </label>
              </div>
            )}
          </section>

          <section className="checkout-section">
            <div className="checkout-section-header">
              <span>03</span>
              <div>
                <h2>Pagamento</h2>
                <p>Escolha sua forma de pagamento.</p>
              </div>
            </div>

            <div className="checkout-pagamentos">
              <button type="button" className={pagamento === "pix" ? "checkout-pagamento ativo" : "checkout-pagamento"} onClick={() => setPagamento("pix")} disabled={finalizandoPedido}>
                <strong>Pix</strong>
                <span>Pagamento instantâneo</span>
              </button>
              <button type="button" disabled className="checkout-pagamento desabilitado">
                <strong>Cartão</strong>
                <span>Crédito ou débito</span>
                <small>Método habilitado em breve.</small>
              </button>
              <button type="button" className={pagamento === "dinheiro" ? "checkout-pagamento ativo" : "checkout-pagamento"} onClick={() => { setPagamento("dinheiro"); setFormaEntrega("retirada"); }} disabled={finalizandoPedido}>
                <strong>Dinheiro</strong>
                <span>Pagamento na retirada</span>
                <small>Somente retirada presencial.</small>
              </button>
            </div>
          </section>
        </div>

        <aside className="checkout-resumo">
          <span className="resumo-label">SEU PEDIDO</span>
          <div className="checkout-resumo-itens">
            {itens.map((item) => (
              <div className="checkout-resumo-item" key={item.id}>
                <div className="checkout-resumo-imagem"><img src={item.imagem} alt={item.nome} /></div>
                <div className="checkout-resumo-info">
                  <strong>{item.nome}</strong>
                  <span>{item.cor} · {item.tamanho}</span>
                  <span>Qtd. {item.quantidade}</span>
                </div>
                <strong>{formatarPreco(Number(item.preco) * Number(item.quantidade))}</strong>
              </div>
            ))}
          </div>
          <div className="checkout-resumo-linha"><span>Subtotal</span><strong>{formatarPreco(subtotal)}</strong></div>
          <div className="checkout-resumo-linha"><span>Entrega</span><span>A combinar</span></div>
          <div className="checkout-resumo-total"><span>Total</span><strong>{formatarPreco(subtotal)}</strong></div>
          <button type="submit" className="checkout-finalizar" disabled={finalizandoPedido}>
            {finalizandoPedido ? "REGISTRANDO PEDIDO..." : "FINALIZAR PEDIDO"}
          </button>
          <p className="checkout-seguranca">Seus dados serão utilizados apenas para processar seu pedido.</p>
        </aside>
      </form>
    </main>
  );
}

export default Checkout;
