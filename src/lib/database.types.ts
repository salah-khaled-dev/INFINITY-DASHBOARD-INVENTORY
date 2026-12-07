export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      app_owner: {
        Row: {
          assigned_at: string
          singleton: boolean
          user_id: string
        }
        ComputedFields: never
        Insert: {
          assigned_at?: string
          singleton?: boolean
          user_id: string
        }
        Update: {
          assigned_at?: string
          singleton?: boolean
          user_id?: string
        }
        Relationships: []
      }
      categories: {
        Row: {
          created_at: string
          id: string
          name: string
          sort_order: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
          sort_order?: number
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          sort_order?: number
        }
        Relationships: []
      }
      closing_amendments: {
        Row: {
          amended_at: string
          amended_by: string | null
          closing_id: string
          id: string
          previous_snapshot: NonNullable<Json>
          reason: string
        }
        ComputedFields: never
        Insert: {
          amended_at?: string
          amended_by?: string | null
          closing_id: string
          id?: string
          previous_snapshot: NonNullable<Json>
          reason: string
        }
        Update: {
          amended_at?: string
          amended_by?: string | null
          closing_id?: string
          id?: string
          previous_snapshot?: NonNullable<Json>
          reason?: string
        }
        Relationships: [
          {
            foreignKeyName: "closing_amendments_closing_id_fkey"
            columns: ["closing_id"]
            isOneToOne: false
            referencedRelation: "daily_closings"
            referencedColumns: ["id"]
          },
        ]
      }
      closing_invoices: {
        Row: {
          amount: number
          amount_input: string
          amount_paid: number
          closing_id: string
          created_at: string
          customer_mobile: string
          customer_name: string
          description: string
          id: string
          invoice_no: string
          outstanding: number | null
          paid_input: string
          payment_method: string
          position: number
          row_key: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          amount_input?: string
          amount_paid: number
          closing_id: string
          created_at?: string
          customer_mobile?: string
          customer_name?: string
          description?: string
          id?: string
          invoice_no: string
          outstanding?: never
          paid_input?: string
          payment_method: string
          position: number
          row_key: string
        }
        Update: {
          amount?: number
          amount_input?: string
          amount_paid?: number
          closing_id?: string
          created_at?: string
          customer_mobile?: string
          customer_name?: string
          description?: string
          id?: string
          invoice_no?: string
          outstanding?: never
          paid_input?: string
          payment_method?: string
          position?: number
          row_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "closing_invoices_closing_id_fkey"
            columns: ["closing_id"]
            isOneToOne: false
            referencedRelation: "daily_closings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "closing_invoices_payment_method_fkey"
            columns: ["payment_method"]
            isOneToOne: false
            referencedRelation: "payment_methods"
            referencedColumns: ["code"]
          },
        ]
      }
      daily_closings: {
        Row: {
          blank_rows: number
          business_date: string
          created_at: string
          draft_rows: Json | null
          finalized_at: string | null
          finalized_by: string | null
          id: string
          invoice_count: number | null
          last_modification_reason: string | null
          last_modified_at: string | null
          layout_version: number
          manager_name: string
          payment_breakdown: Json | null
          record_version: number
          revision: number
          status: string
          total_collected: number | null
          total_outstanding: number | null
          total_sales: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          blank_rows?: number
          business_date: string
          created_at?: string
          draft_rows?: Json | null
          finalized_at?: string | null
          finalized_by?: string | null
          id?: string
          invoice_count?: number | null
          last_modification_reason?: string | null
          last_modified_at?: string | null
          layout_version?: number
          manager_name?: string
          payment_breakdown?: Json | null
          record_version?: number
          revision?: number
          status: string
          total_collected?: number | null
          total_outstanding?: number | null
          total_sales?: number | null
          updated_at?: string
        }
        Update: {
          blank_rows?: number
          business_date?: string
          created_at?: string
          draft_rows?: Json | null
          finalized_at?: string | null
          finalized_by?: string | null
          id?: string
          invoice_count?: number | null
          last_modification_reason?: string | null
          last_modified_at?: string | null
          layout_version?: number
          manager_name?: string
          payment_breakdown?: Json | null
          record_version?: number
          revision?: number
          status?: string
          total_collected?: number | null
          total_outstanding?: number | null
          total_sales?: number | null
          updated_at?: string
        }
        Relationships: []
      }
      inventory_movements: {
        Row: {
          balance_after: number | null
          balance_before: number | null
          corrects_movement_id: string | null
          created_by: string | null
          entry: NonNullable<Json>
          id: string
          movement_type: string
          notes: string
          occurred_at: string
          posted_at: string | null
          product_id: string
          quantity: number
          reason_text: string
          recorded_at: string
          reference: string | null
          status: string
          unit_id: string
          waste_reason: string | null
        }
        ComputedFields: never
        Insert: {
          balance_after?: number | null
          balance_before?: number | null
          corrects_movement_id?: string | null
          created_by?: string | null
          entry?: NonNullable<Json>
          id: string
          movement_type: string
          notes?: string
          occurred_at: string
          posted_at?: string | null
          product_id: string
          quantity: number
          reason_text?: string
          recorded_at?: string
          reference?: string | null
          status?: string
          unit_id: string
          waste_reason?: string | null
        }
        Update: {
          balance_after?: number | null
          balance_before?: number | null
          corrects_movement_id?: string | null
          created_by?: string | null
          entry?: NonNullable<Json>
          id?: string
          movement_type?: string
          notes?: string
          occurred_at?: string
          posted_at?: string | null
          product_id?: string
          quantity?: number
          reason_text?: string
          recorded_at?: string
          reference?: string | null
          status?: string
          unit_id?: string
          waste_reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "inventory_movements_corrects_movement_id_fkey"
            columns: ["corrects_movement_id"]
            isOneToOne: false
            referencedRelation: "inventory_movements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_movements_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "product_balances"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "inventory_movements_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_movements_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_methods: {
        Row: {
          code: string
          label_ar: string
          sort_order: number
        }
        ComputedFields: never
        Insert: {
          code: string
          label_ar: string
          sort_order: number
        }
        Update: {
          code?: string
          label_ar?: string
          sort_order?: number
        }
        Relationships: []
      }
      products: {
        Row: {
          active: boolean
          category_id: string
          created_at: string
          id: string
          min_stock: number
          name: string
          notes: string
          roll_length: number | null
          roll_mode: string
          unit_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          category_id: string
          created_at?: string
          id?: string
          min_stock?: number
          name: string
          notes?: string
          roll_length?: number | null
          roll_mode?: string
          unit_id: string
          updated_at?: string
        }
        Update: {
          active?: boolean
          category_id?: string
          created_at?: string
          id?: string
          min_stock?: number
          name?: string
          notes?: string
          roll_length?: number | null
          roll_mode?: string
          unit_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "products_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      units: {
        Row: {
          allows_fraction: boolean
          built_in: boolean
          code: string | null
          created_at: string
          id: string
          name: string
          symbol: string
        }
        ComputedFields: never
        Insert: {
          allows_fraction?: boolean
          built_in?: boolean
          code?: string | null
          created_at?: string
          id?: string
          name: string
          symbol: string
        }
        Update: {
          allows_fraction?: boolean
          built_in?: boolean
          code?: string | null
          created_at?: string
          id?: string
          name?: string
          symbol?: string
        }
        Relationships: []
      }
    }
    Views: {
      product_balances: {
        Row: {
          balance: number | null
          product_id: string | null
        }
        ComputedFields: never
        Relationships: []
      }
    }
    Functions: {
      amend_daily_closing: {
        Args: {
          p_business_date: string
          p_expected_stamp: number
          p_manager_name: string
          p_reason: string
          p_rows: Json
        }
        Returns: undefined
      }
      finalize_daily_closing: {
        Args: {
          p_blank_rows: number
          p_business_date: string
          p_expected_revision: number
          p_manager_name: string
          p_reviewed_invoice_count?: number
          p_reviewed_total_collected?: number
          p_reviewed_total_sales?: number
          p_rows: Json
        }
        Returns: string
      }
      import_backup: { Args: { p: Json }; Returns: Json }
      inventory_reconciliation: {
        Args: Record<PropertyKey, never>
        Returns: {
          movement_id: string
          product_id: string
          recomputed_after: number
          stored_after: number
        }[]
      }
      is_owner: { Args: Record<PropertyKey, never>; Returns: boolean }
      post_inventory_movement: {
        Args: {
          p_corrects_movement_id?: string
          p_entry: Json
          p_expected_after?: number
          p_expected_before?: number
          p_id: string
          p_notes?: string
          p_occurred_at: string
          p_product_id: string
          p_quantity: number
          p_reason_text?: string
          p_type: string
          p_waste_reason?: string
        }
        Returns: Json
      }
      save_closing_draft: {
        Args: {
          p_blank_rows: number
          p_business_date: string
          p_expected_revision: number
          p_layout_version: number
          p_manager_name: string
          p_rows: Json
        }
        Returns: number
      }
      save_product: {
        Args: {
          p_active: boolean
          p_category_id: string
          p_id: string
          p_min_stock: number
          p_name: string
          p_notes: string
          p_opening_entry?: Json
          p_opening_id?: string
          p_opening_occurred_at?: string
          p_opening_quantity?: number
          p_roll_length: number
          p_roll_mode: string
          p_unit_id: string
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
