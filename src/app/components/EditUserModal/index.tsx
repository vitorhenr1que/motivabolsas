import { PiX, PiUser, PiMapPin, PiIdentificationCard, PiFloppyDisk, PiWarningCircle, PiReceipt } from "react-icons/pi";
import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useState, FormEvent } from "react";
import styles from './style.module.scss';
import axios from "axios"; // Using direct axios or api service
import { api } from "../../services/api"; // Assuming this is set up correctly

interface AddressProps {
    id: string;
    cep: string;
    city: string;
    complement: string;
    neighborhood: string;
    number: string;
    street: string;
    uf: string;
}

interface UserProps {
    id: string;
    name: string;
    email: string;
    phone: string;
    cpf: string;
    customerId: string; // Read-only
    createdAt: string | Date; // Read-only
    targetPaid?: boolean; target?: string; review?: boolean; closed?: boolean;
    activePeriod?: string;
    refunded?: boolean;
    payments?: { source: string | null; refundedAt: string | null; resumedAt?: string; refundOperator: string | null; refundReason: string | null; period: string; confirmedAt: string; operator: string | null; reason: string | null }[];
    currentPayment: boolean; // Status da Bolsa
    firstPayment: boolean; // Contrato Assinado
    renovacao: number;
    course?: string;
    instituition?: string;
    discount?: string;
    addresses: AddressProps[];
}

interface EditUserModalProps {
    user: UserProps | null;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onSuccess: () => void;
    adminKey: string;
}

export function EditUserModal({ user, open, onOpenChange, onSuccess, adminKey }: EditUserModalProps) {
    const [loading, setLoading] = useState(false);

    // Form States
    const [name, setName] = useState("");
    const [email, setEmail] = useState("");
    const [phone, setPhone] = useState("");
    const [renovacao, setRenovacao] = useState(0);
    const [course, setCourse] = useState("");
    const [instituition, setInstituition] = useState("");
    const [discount, setDiscount] = useState("");

    // Address State (assuming single address for editing)
    const [address, setAddress] = useState<AddressProps | null>(null);

    useEffect(() => {
        if (user) {
            setName(user.name);
            setEmail(user.email);
            setPhone(user.phone);
            setRenovacao(user.renovacao);
            setCourse(user.course || "");
            setInstituition(user.instituition || "");
            setDiscount(user.discount || "");

            if (user.addresses && user.addresses.length > 0) {
                setAddress({ ...user.addresses[0] });
            } else {
                // If no address, create empty structure (though id is missing)
                // In a real scenario we'd handle create vs update address
                setAddress({
                    id: "",
                    cep: "",
                    city: "",
                    complement: "",
                    neighborhood: "",
                    number: "",
                    street: "",
                    uf: ""
                });
            }
        }
    }, [user, open]);

    const handleAddressChange = (field: keyof AddressProps, value: string) => {
        if (address) {
            setAddress({ ...address, [field]: value });
        }
    };

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault();
        if (!user) return;

        setLoading(true);

        try {
            await api.put(`usuarios/${user.id}`, {
                secret_key: adminKey,
                name,
                email,
                phone,
                course,
                institution: instituition,
                discount,
                address // This sends the updated address object
            });

            alert("Usuário atualizado com sucesso!");
            onSuccess();
            onOpenChange(false);
        } catch (error: any) {
            console.error(error);
            alert(error.response?.data?.error || "Erro ao atualizar usuário.");
        } finally {
            setLoading(false);
        }
    };

    if (!user) return null;

    const refund = async (period: string) => {
        const operator = window.prompt("Nome do responsável pelo registro do reembolso")?.trim()
        if (!operator) return
        const reason = window.prompt("Informe o motivo, o valor e a referência do comprovante de reembolso de " + period)?.trim()
        if (!reason) return
        if (!window.confirm(`Cancelar a bolsa de ${user.name} em ${period}?\n\nConfirme apenas se o dinheiro já foi devolvido. O desconto do cadastro voltará ao padrão do curso. O aluno poderá retomar a bolsa pagando um novo boleto. Nenhuma transferência será feita pelo sistema.`)) return
        setLoading(true)
        try {
            await api.put("admin/refund", { id: user.id, period, operator, reason, secret_key: adminKey })
            onSuccess()
            onOpenChange(false)
            alert("Bolsa de " + period + " cancelada e reembolso registrado.")
        } catch (error: any) {
            alert(error.response?.data?.error || "Não foi possível registrar o reembolso.")
        } finally {
            setLoading(false)
        }
    }

    return (
        <Dialog.Root open={open} onOpenChange={onOpenChange}>
            <Dialog.Portal>
                <Dialog.Overlay className={styles.DialogOverlay} />
                <Dialog.Content className={styles.DialogContent}>
                    <Dialog.Title className={styles.DialogTitle}>Editar Usuário</Dialog.Title>

                    <form onSubmit={handleSubmit}>
                        <div className={styles.sectionTitle}>
                            <PiUser /> Dados Pessoais
                        </div>
                        <div className={styles.grid}>
                            {/* Read Only Fields */}
                            <div className={styles.field}>
                                <label>ID</label>
                                <input type="text" value={user.id} disabled />
                            </div>
                            <div className={styles.field}>
                                <label>CPF</label>
                                <input type="text" value={user.cpf} disabled />
                            </div>
                            <div className={styles.field}>
                                <label>Stripe ID</label>
                                <input type="text" value={user.customerId} disabled />
                            </div>
                            <div className={styles.field}>
                                <label>Criado em</label>
                                <input type="text" value={new Date(user.createdAt).toLocaleDateString()} disabled />
                            </div>

                            {/* Editable Fields */}
                            <div className={`${styles.field} ${styles.full}`}>
                                <label>Nome</label>
                                <input
                                    type="text"
                                    value={name}
                                    onChange={(e) => setName(e.target.value)}
                                    required
                                />
                            </div>
                            <div className={styles.field}>
                                <label>E-mail</label>
                                <input
                                    type="email"
                                    value={email}
                                    onChange={(e) => setEmail(e.target.value)}
                                    required
                                />
                            </div>
                            <div className={styles.field}>
                                <label>Telefone</label>
                                <input
                                    type="text"
                                    value={phone}
                                    onChange={(e) => setPhone(e.target.value)}
                                    required
                                />
                            </div>
                            <div className={styles.field}>
                                <label>Renovações</label>
                                <input
                                    type="number"
                                    value={renovacao}
                                    readOnly
                                />
                            </div>
                        </div>

                        <div className={styles.sectionTitle}>
                            <PiIdentificationCard /> Acadêmico
                        </div>
                        <div className={styles.grid}>
                            <div className={styles.field}>
                                <label>Curso</label>
                                <input
                                    type="text"
                                    value={course}
                                    onChange={(e) => setCourse(e.target.value)}
                                />
                            </div>
                            <div className={styles.field}>
                                <label>Instituição</label>
                                <input
                                    type="text"
                                    value={instituition}
                                    onChange={(e) => setInstituition(e.target.value)}
                                />
                            </div>
                            <div className={styles.field}>
                                <label>Desconto (%)</label>
                                <input
                                    type="text"
                                    value={discount}
                                    onChange={(e) => setDiscount(e.target.value)}
                                />
                            </div>
                        </div>

                        {/* Address Fields */}
                        <div className={styles.sectionTitle}>
                            <PiMapPin /> Endereço
                        </div>

                        {address && (
                            <div className={styles.grid}>
                                <div className={styles.field}>
                                    <label>CEP</label>
                                    <input type="text" value={address.cep} onChange={(e) => handleAddressChange('cep', e.target.value)} />
                                </div>
                                <div className={`${styles.field} ${styles.full}`}>
                                    <label>Rua</label>
                                    <input type="text" value={address.street} onChange={(e) => handleAddressChange('street', e.target.value)} />
                                </div>
                                <div className={styles.field}>
                                    <label>Número</label>
                                    <input type="text" value={address.number} onChange={(e) => handleAddressChange('number', e.target.value)} />
                                </div>
                                <div className={styles.field}>
                                    <label>Complemento</label>
                                    <input type="text" value={address.complement} onChange={(e) => handleAddressChange('complement', e.target.value)} />
                                </div>
                                <div className={styles.field}>
                                    <label>Bairro</label>
                                    <input type="text" value={address.neighborhood} onChange={(e) => handleAddressChange('neighborhood', e.target.value)} />
                                </div>
                                <div className={styles.field}>
                                    <label>Cidade</label>
                                    <input type="text" value={address.city} onChange={(e) => handleAddressChange('city', e.target.value)} />
                                </div>
                                <div className={styles.field}>
                                    <label>UF</label>
                                    <input type="text" value={address.uf} onChange={(e) => handleAddressChange('uf', e.target.value)} maxLength={2} />
                                </div>
                            </div>
                        )}

                        <div className={styles.sectionTitle}>
                            <PiWarningCircle /> Status do Sistema
                        </div>

                        {user.review ? <p>Histórico em revisão. Confira os comprovantes antes de liberar cobranças.</p> :
                            user.refunded ? null : user.targetPaid ? <p>Pagamento confirmado para {user.target}.</p> : user.target && !user.closed ? <button type="button" className={styles.manualPaymentButton} disabled={loading} onClick={async () => {
                                const operator = window.prompt("Nome do responsável pela baixa")
                                if (!operator?.trim()) return
                                const reason = window.prompt("Observação obrigatória da baixa manual de " + user.target + " (justificativa e referência do pagamento)")
                                if (!reason?.trim() || !window.confirm(`Registrar baixa manual de ${user.name} para ${user.target}?\n\nA baixa encerra a pendência no sistema e não cancela o boleto no Inter.`)) return
                                setLoading(true)
                                try {
                                    await api.put("update-payment", { id: user.id, period: user.target, operator, reason, secret_key: adminKey })
                                    onSuccess()
                                    onOpenChange(false)
                                } catch (error: any) {
                                    alert(error.response?.data?.error || "Falha ao confirmar pagamento.")
                                } finally { setLoading(false) }
                            }}>
                                <PiReceipt size={18} aria-hidden="true" />
                                <span>Registrar baixa manual de {user.target}</span>
                            </button> : <p>Sem campanha em aberto.</p>}
                        {!user.review && user.payments?.filter(p => !p.refundedAt && user.activePeriod && p.period >= user.activePeriod).map(payment => (
                            <button key={payment.period} type="button" disabled={loading}
                                className={`${styles.manualPaymentButton} ${styles.refundButton}`}
                                onClick={() => refund(payment.period)}>
                                Cancelar bolsa de {payment.period} e registrar reembolso manual
                            </button>
                        ))}
                        {user.payments?.filter(p => p.refundedAt).map(payment => (
                            <div className={styles.manualNote} key={payment.period + payment.refundedAt}>
                                <strong>{payment.resumedAt ? "Bolsa retomada" : "Bolsa cancelada"} · Reembolso manual de {payment.period}</strong>
                                {payment.resumedAt && <span>Retomada em {new Date(payment.resumedAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}</span>}
                                <span>{payment.refundOperator} · {new Date(payment.refundedAt!).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}</span>
                                <p>{payment.refundReason}</p>
                            </div>
                        ))}
                        {user.payments?.filter(p => p.source === "MANUAL").map(payment => (
                            <div className={styles.manualNote} key={payment.period + payment.confirmedAt}>
                                <strong>Baixa manual · {payment.period}</strong>
                                <span>{payment.operator || "Responsável não informado"} · {new Date(payment.confirmedAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" })}</span>
                                <p>Observação: {payment.reason || "Não informada"}</p>
                            </div>
                        ))}

                        <div className={styles.actions}>
                            <button type="button" className={styles.cancelButton} onClick={() => onOpenChange(false)}>Cancelar</button>
                            <button type="submit" className={styles.saveButton} disabled={loading}>
                                {loading ? "Salvando..." : <><PiFloppyDisk size={18} /> Salvar Alterações</>}
                            </button>
                        </div>
                    </form>

                    <Dialog.Close asChild>
                        <button className={styles.closeButton} aria-label="Fechar">
                            <PiX />
                        </button>
                    </Dialog.Close>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    )
}
